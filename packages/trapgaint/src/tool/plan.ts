import path from "path"
import { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { Effect, Schema } from "effect"
import { Tool } from "./tool"
import { Question } from "../question"
import { Session } from "@/session/session"
import { Provider } from "@/provider/provider"
import { InstanceState } from "@/effect/instance-state"
import { MessageID, PartID } from "../session/schema"
import ENTER_DESCRIPTION from "./plan-enter.txt"
import EXIT_DESCRIPTION from "./plan-exit.txt"

export const Parameters = Schema.Struct({})

export const EnterParameters = Schema.Struct({
  reason: Schema.optional(Schema.String).annotate({
    description: "Why this needs planning first, in a sentence. Shown to the user with the question.",
  }),
})

type EnterMetadata = {
  accepted: boolean
  reason?: string
}

function selected(answers: readonly Question.Answer[], option: "Yes" | "No") {
  return answers.length === 1 && answers[0]?.length === 1 && answers[0][0] === option
}

export const PlanEnterTool = Tool.define<
  typeof EnterParameters,
  EnterMetadata,
  Session.Service | Question.Service | Provider.Service
>(
  "plan_enter",
  Effect.gen(function* () {
    const session = yield* Session.Service
    const question = yield* Question.Service
    const provider = yield* Provider.Service

    return {
      description: ENTER_DESCRIPTION,
      parameters: EnterParameters,
      execute: (params: Schema.Schema.Type<typeof EnterParameters>, ctx: Tool.Context<EnterMetadata>) =>
        Effect.gen(function* () {
          const answers = yield* question.ask({
            sessionID: ctx.sessionID,
            questions: [
              {
                question: params.reason
                  ? `${params.reason} Switch to the plan agent and design the approach first?`
                  : "This looks worth planning before writing code. Switch to the plan agent?",
                header: "Plan Agent",
                custom: false,
                options: [
                  { label: "Yes", description: "Switch to the plan agent and write a plan before editing anything" },
                  { label: "No", description: "Stay on this agent and implement directly" },
                ],
              },
            ],
            tool: ctx.callID ? { messageID: ctx.messageID, callID: ctx.callID } : undefined,
          })

          if (selected(answers, "No")) {
            return {
              title: "Staying on this agent",
              metadata: { accepted: false, reason: params.reason },
              output: "The user declined planning. Implement directly and do not ask again for this request.",
            }
          }
          if (!selected(answers, "Yes")) return yield* new Question.RejectedError()

          const messages = yield* session.messages({ sessionID: ctx.sessionID }).pipe(Effect.orDie)
          const lastUser = messages.findLast((item) => item.info.role === "user" && item.info.model)
          const model =
            lastUser?.info.role === "user" && lastUser.info.model ? lastUser.info.model : yield* provider.defaultModel()

          const msg: SessionV1.User = {
            id: MessageID.ascending(),
            sessionID: ctx.sessionID,
            role: "user",
            time: { created: Date.now() },
            agent: "plan",
            model,
          }
          yield* session.updateMessage(msg)
          yield* session.updatePart({
            id: PartID.ascending(),
            messageID: msg.id,
            sessionID: ctx.sessionID,
            type: "text",
            text: "Switched to the plan agent. Research what the change touches, then write the plan. Do not edit files.",
            synthetic: true,
          } satisfies SessionV1.TextPart)

          return {
            title: "Switching to plan agent",
            metadata: { accepted: true, reason: params.reason },
            output: "User approved planning. Wait for further instructions.",
          }
        }).pipe(Effect.orDie),
    }
  }),
)

export const PlanExitTool = Tool.define(
  "plan_exit",
  Effect.gen(function* () {
    const session = yield* Session.Service
    const question = yield* Question.Service
    const provider = yield* Provider.Service

    return {
      description: EXIT_DESCRIPTION,
      parameters: Parameters,
      execute: (_params: {}, ctx: Tool.Context) =>
        Effect.gen(function* () {
          const instance = yield* InstanceState.context
          const info = yield* session.get(ctx.sessionID)
          const plan = path.relative(instance.worktree, Session.plan(info, instance))
          const answers = yield* question.ask({
            sessionID: ctx.sessionID,
            questions: [
              {
                question: `Plan at ${plan} is complete. Would you like to switch to the build agent and start implementing?`,
                header: "Build Agent",
                custom: false,
                options: [
                  { label: "Yes", description: "Switch to build agent and start implementing the plan" },
                  { label: "No", description: "Stay with plan agent to continue refining the plan" },
                ],
              },
            ],
            tool: ctx.callID ? { messageID: ctx.messageID, callID: ctx.callID } : undefined,
          })

          if (!selected(answers, "Yes")) return yield* new Question.RejectedError()

          const messages = yield* session.messages({ sessionID: ctx.sessionID }).pipe(Effect.orDie)
          const lastUser = messages.findLast((item) => item.info.role === "user" && item.info.model)
          const model =
            lastUser?.info.role === "user" && lastUser.info.model ? lastUser.info.model : yield* provider.defaultModel()

          const msg: SessionV1.User = {
            id: MessageID.ascending(),
            sessionID: ctx.sessionID,
            role: "user",
            time: { created: Date.now() },
            agent: "build",
            model,
          }
          yield* session.updateMessage(msg)
          yield* session.updatePart({
            id: PartID.ascending(),
            messageID: msg.id,
            sessionID: ctx.sessionID,
            type: "text",
            text: `The plan at ${plan} has been approved, you can now edit files. Execute the plan`,
            synthetic: true,
          } satisfies SessionV1.TextPart)

          return {
            title: "Switching to build agent",
            output: "User approved switching to build agent. Wait for further instructions.",
            metadata: {},
          }
        }).pipe(Effect.orDie),
    }
  }),
)
