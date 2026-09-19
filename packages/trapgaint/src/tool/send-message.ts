import { Effect, Schema, Scope } from "effect"
import { BackgroundJob } from "@/background/job"
import { Session } from "@/session/session"
import { SessionID, MessageID } from "@/session/schema"
import type { TaskPromptOps } from "./task"
import DESCRIPTION from "./send-message.txt"
import * as Tool from "./tool"

export const Parameters = Schema.Struct({
  to: Schema.String.annotate({
    description:
      "The task id of a subagent this session launched, or enough of its title to identify it. Not a session you did not start.",
  }),
  message: Schema.String.annotate({
    description: "What to tell it. Write it to stand alone — the recipient does not share your context.",
  }),
  summary: Schema.optional(Schema.String).annotate({
    description: "A few words describing the message, shown to the user in place of the full text.",
  }),
})

type Metadata = {
  task_id: string
  delivery: "queued" | "resumed"
  summary?: string
}

function envelope(input: { from: string; title?: string; text: string }) {
  return [
    `<message from="${input.from}"${input.title ? ` title="${input.title.replaceAll('"', "'")}"` : ""}>`,
    input.text,
    "</message>",
    "",
    "This came from the session that launched you. Act on it, then report back in your final message as usual.",
  ].join("\n")
}

function reply(input: { from: string; title?: string; text: string }) {
  return [
    `<message_reply from="${input.from}"${input.title ? ` title="${input.title.replaceAll('"', "'")}"` : ""}>`,
    input.text || "(it reported nothing)",
    "</message_reply>",
  ].join("\n")
}

export const SendMessageTool = Tool.define<
  typeof Parameters,
  Metadata,
  Session.Service | BackgroundJob.Service | Scope.Scope
>(
  "send_message",
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const background = yield* BackgroundJob.Service
    const scope = yield* Scope.Scope

    /** Every session below the caller, breadth-first. The caller may only message
     *  its own subtree: a session id is guessable, and reaching sideways into a
     *  sibling's conversation is not something a subagent should be able to do. */
    const descendants = Effect.fnUntraced(function* (root: SessionID) {
      const out: Session.Info[] = []
      let frontier = [root]
      for (let depth = 0; depth < 8 && frontier.length; depth++) {
        const next: SessionID[] = []
        for (const parent of frontier) {
          const children = yield* sessions.children(parent).pipe(Effect.catch(() => Effect.succeed([])))
          for (const child of children) {
            out.push(child)
            next.push(child.id)
          }
        }
        frontier = next
      }
      return out
    })

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "send_message",
            patterns: [params.to, "*"],
            always: ["*"],
            metadata: { to: params.to, summary: params.summary },
          })

          const candidates = yield* descendants(ctx.sessionID)
          if (candidates.length === 0) {
            throw new Error("This session has not launched any subagents, so there is nobody to message.")
          }

          const wanted = params.to.trim()
          const lowered = wanted.toLowerCase()
          const byID = candidates.find((item) => item.id === wanted)
          const byTitle = byID ? [] : candidates.filter((item) => item.title.toLowerCase().includes(lowered))
          if (!byID && byTitle.length === 0) {
            throw new Error(
              `No subagent of this session matches "${params.to}". Known: ${candidates
                .map((item) => `${item.id} (${item.title})`)
                .join(", ")}`,
            )
          }
          if (!byID && byTitle.length > 1) {
            throw new Error(
              `"${params.to}" matches ${byTitle.length} subagents: ${byTitle
                .map((item) => `${item.id} (${item.title})`)
                .join(", ")}. Use the task id.`,
            )
          }
          const target = byID ?? byTitle[0]!

          const ops = ctx.extra?.["promptOps"] as TaskPromptOps | undefined
          if (!ops) throw new Error("send_message requires promptOps in ctx.extra")

          const from = yield* sessions.get(ctx.sessionID).pipe(Effect.catchCause(() => Effect.succeed(undefined)))
          const deliver = Effect.fn("SendMessageTool.deliver")(function* () {
            const parts = yield* ops.resolvePromptParts(
              envelope({ from: ctx.sessionID, title: from?.title, text: params.message }),
            )
            const result = yield* ops.prompt({
              messageID: MessageID.ascending(),
              sessionID: target.id,
              agent: target.agent,
              parts: parts.map((part) => (part.type === "text" ? { ...part, synthetic: true } : part)),
            })
            return result.parts.findLast((item) => item.type === "text")?.text ?? ""
          })

          /** Hand the answer back the same way a background task's result arrives:
           *  a synthetic user message in the caller's session, delivered by a fiber
           *  that outlives this tool call. */
          const notify = Effect.fn("SendMessageTool.notify")(function* () {
            yield* background.wait({ id: target.id }).pipe(
              Effect.flatMap((waited) => {
                if (!waited.info || waited.info.status === "cancelled") return Effect.void
                const text =
                  waited.info.status === "error"
                    ? (waited.info.error ?? "It failed without saying why.")
                    : (waited.info.output ?? "")
                return Effect.gen(function* () {
                  const parent = yield* sessions
                    .get(ctx.sessionID)
                    .pipe(Effect.catchCause(() => Effect.succeed(undefined)))
                  yield* ops
                    .prompt({
                      sessionID: ctx.sessionID,
                      agent: parent?.agent ?? ctx.agent,
                      parts: [
                        {
                          type: "text",
                          synthetic: true,
                          text: reply({ from: target.id, title: target.title, text }),
                        },
                      ],
                    })
                    .pipe(Effect.ignore)
                }).pipe(Effect.forkIn(scope, { startImmediately: true }), Effect.asVoid)
              }),
              Effect.forkIn(scope, { startImmediately: true }),
            )
          })

          // A running task gets the message appended to its own job, so it lands
          // when the current turn ends instead of racing it.
          const extended = yield* background.extend({ id: target.id, run: deliver() })
          if (extended) {
            yield* notify()
            return {
              title: params.summary ?? `Message to ${target.title}`,
              metadata: { task_id: target.id, delivery: "queued" as const, summary: params.summary },
              output: [
                `Queued for ${target.id} (${target.title}), which is still running.`,
                "It will see the message when it finishes what it is on, and you will be notified when it replies.",
                "Do not poll for that reply.",
              ].join("\n"),
            }
          }

          yield* background.start({
            id: target.id,
            type: "send_message",
            title: params.summary ?? `Message to ${target.title}`,
            metadata: { parentSessionId: ctx.sessionID, sessionId: target.id, background: true },
            run: deliver().pipe(Effect.onInterrupt(() => ops.cancel(target.id))),
          })
          yield* notify()

          return {
            title: params.summary ?? `Message to ${target.title}`,
            metadata: { task_id: target.id, delivery: "resumed" as const, summary: params.summary },
            output: [
              `Sent to ${target.id} (${target.title}), which was idle and is now working on it with its whole transcript in context.`,
              "You will be notified when it replies. Do not poll for that reply.",
            ].join("\n"),
          }
        }),
    }
  }),
)
