import { Database } from "@trapgaint-ai/core/database/database"
import type { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { Deferred, Effect, Latch, Option, Semaphore } from "effect"
import type { Question } from "@/question"
import { MessageV2 } from "./message-v2"
import type { MessageID, SessionID } from "./schema"
import type { Session } from "./session"

// A question belongs to a run. The individual provider streams that use it end much earlier.
export function makeClarification(input: {
  sessionID: SessionID
  questions: Question.Interface
  sessions: Session.Interface
  database: Database.Interface
}) {
  const lock = Semaphore.makeUnsafe(1)
  const wake = Latch.makeUnsafe()
  const asked = new Set<string>()
  let pending: Question.PendingEntry | undefined
  let dismissed: MessageID | undefined
  let owner: MessageID | undefined
  let closed = false

  const open = (user: MessageID, request: Question.Input) =>
    lock
      .withPermit(
        Effect.gen(function* () {
          if (closed || pending || dismissed === user || request.sessionID !== input.sessionID) return
          const key = JSON.stringify([user, request.questions.map((item) => item.question.trim().toLowerCase())])
          if (asked.has(key)) return
          pending = yield* input.questions.open(request)
          owner = user
          asked.add(key)
          return pending.info
        }),
      )
      .pipe(Effect.uninterruptible)

  const collect = Effect.fnUntraced(function* () {
    if (!pending || !Deferred.isDoneUnsafe(pending.deferred)) return
    const entry = pending
    const result = yield* Deferred.await(entry.deferred).pipe(Effect.option)
    const answers = Option.getOrElse(result, () => [])
      .slice(0, entry.info.questions.length)
      .map((group) => group.filter((value) => value.trim()))
    const answered = answers.some((group) => group.length > 0)
    if (!answered) dismissed = owner
    pending = undefined
    const output = answered
      ? "User reply to the earlier question: " +
        JSON.stringify(
          entry.info.questions.map((item, index) => ({ question: item.question, answers: answers[index] ?? [] })),
        )
      : "The user dismissed this question. Leave the decision unresolved. Do not repeat the question or assume consent."
    const tool = entry.info.tool
    const message =
      tool &&
      (yield* MessageV2.get({ sessionID: input.sessionID, messageID: tool.messageID }).pipe(
        Effect.provideService(Database.Service, input.database),
        Effect.option,
      ))
    const part =
      message && Option.isSome(message)
        ? message.value.parts.find(
            (part) =>
              part.type === "tool" &&
              part.tool === "question" &&
              part.callID === tool?.callID &&
              part.state.status === "completed" &&
              part.state.metadata.requestID === entry.info.id,
          )
        : undefined
    if (part?.type === "tool" && part.state.status === "completed") {
      yield* input.sessions.updatePart({
        ...part,
        state: {
          ...part.state,
          title: answered ? "Question answered" : "Question dismissed",
          output,
          metadata: { ...part.state.metadata, answers, pending: false, dismissed: !answered },
        },
      })
    }
    // A short user turn also allows providers that reject an assistant prefill to resume.
    // Include the reply itself here only when compaction removed its original tool result.
    return (messages: SessionV1.WithParts[]) => {
      const visible = messages.some(
        (msg) =>
          msg.info.id === tool?.messageID &&
          msg.parts.some(
            (p) =>
              p.type === "tool" &&
              p.id === part?.id &&
              p.state.status === "completed" &&
              !p.state.time.compacted &&
              p.state.output === output,
          ),
      )
      if (!visible) return output
      if (!answered) return "Complete only independent work and tell the user what remains unresolved."
      return "Apply the user's reply in the earlier question result. Continue remaining work, respect newer instructions and verify the result."
    }
  }, Effect.uninterruptible)

  const close = () =>
    lock.withPermit(
      Effect.gen(function* () {
        closed = true
        if (!pending) return
        if (!Deferred.isDoneUnsafe(pending.deferred)) {
          // A concurrent reply may own the request while its event is being delivered.
          const entry = pending
          yield* input.questions
            .reject(entry.info.id)
            .pipe(Effect.catchTag("Question.NotFoundError", () => Deferred.await(entry.deferred).pipe(Effect.ignore)))
        }
        yield* collect()
      }),
    )

  return {
    wake,
    open,
    collect,
    close,
    pending: () => !!pending,
    suppress: (user: MessageID) => !!pending || dismissed === user,
    wait: () =>
      pending ? Effect.raceFirst(Deferred.await(pending.deferred).pipe(Effect.ignore), wake.await) : Effect.void,
  }
}
