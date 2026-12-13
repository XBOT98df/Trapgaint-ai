import { Effect, Schema } from "effect"
import { Tool } from "./tool"
import { Question } from "../question"
import DESCRIPTION from "./question.txt"

const Prompt = Schema.Struct({
  ...Question.Prompt.fields,
  question: Question.Prompt.fields.question.check(Schema.isPattern(/\S/)),
})

export const Parameters = Schema.Struct({
  questions: Schema.mutable(Schema.Array(Prompt)).check(Schema.isMinLength(1)).annotate({
    description: "Questions to ask",
  }),
})

type Metadata = {
  answers: ReadonlyArray<Question.Answer>
  pending?: boolean
  requestID?: Question.Request["id"]
}

export const QuestionTool = Tool.define<typeof Parameters, Metadata, Question.Service>(
  "question",
  Effect.gen(function* () {
    const question = yield* Question.Service

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          const input = {
            sessionID: ctx.sessionID,
            questions: params.questions,
            tool: ctx.callID ? { messageID: ctx.messageID, callID: ctx.callID } : undefined,
          }
          if (ctx.clarify && input.tool) {
            const request = yield* ctx.clarify(input)
            if (!request)
              return {
                title: "Question skipped",
                output:
                  "This question is already open or was asked earlier. Use available answers and keep working on independent steps.",
                metadata: { answers: [] },
              }
            return {
              title: "Waiting for your reply",
              output:
                "Question shown. Continue independent work now. The answer will arrive automatically. If everything left depends on it, give a brief progress update and end this step.",
              metadata: { answers: [], pending: true, requestID: request.id },
            }
          }
          const answers = yield* question.ask(input)
          const formatted = params.questions
            .map((q, i) => `"${q.question}"="${answers[i]?.length ? answers[i].join(", ") : "Unanswered"}"`)
            .join(", ")

          return {
            title: `Asked ${params.questions.length} question${params.questions.length > 1 ? "s" : ""}`,
            output: `User has answered your questions: ${formatted}. You can now continue with the user's answers in mind.`,
            metadata: {
              answers,
            },
          }
        }).pipe(Effect.orDie),
    }
  }),
)
