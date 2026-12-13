import { expect } from "bun:test"
import { Cause, Effect, Exit, Fiber } from "effect"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { SessionProjector } from "@trapgaint-ai/core/session/projector"
import { Agent } from "@/agent/agent"
import { Provider } from "@/provider/provider"
import { Question } from "@/question"
import { MessageID } from "@/session/schema"
import { Session } from "@/session/session"
import { PlanEnterTool, PlanExitTool } from "@/tool/plan"
import type { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { bootstrapReplacement } from "../fixture/fixture"
import { pollWithTimeout, testEffect } from "../lib/effect"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([SessionProjector.node, Session.node, Question.node, Provider.node, Agent.node, Truncate.node]),
    [bootstrapReplacement],
  ),
)

for (const direction of ["enter", "exit"]) {
  it.instance("plan_" + direction + " switches only on a single exact Yes", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const questions = yield* Question.Service
      const sessionID = (yield* sessions.create()).id
      const agent = direction === "enter" ? "build" : "plan"
      const model = { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test-model") }
      yield* sessions.updateMessage({
        id: MessageID.ascending(),
        sessionID,
        role: "user",
        agent,
        model,
        time: { created: 1 },
      })
      const ctx: Tool.Context = {
        sessionID,
        agent,
        messageID: MessageID.ascending(),
        callID: "plan",
        messages: [],
        abort: AbortSignal.any([]),
        ask: () => Effect.void,
        metadata: () => Effect.void,
      }
      const enter = yield* PlanEnterTool
      const exit = yield* PlanExitTool
      const tool = direction === "enter" ? yield* enter.init() : yield* exit.init()
      const answer = Effect.fnUntraced(function* (answers?: Question.Answer[]) {
        const execution: Effect.Effect<Tool.ExecuteResult> = tool.execute({}, ctx)
        const fiber = yield* execution.pipe(Effect.exit, Effect.forkScoped)
        const request = yield* pollWithTimeout(
          questions.list().pipe(Effect.map((items) => items.find((item) => item.sessionID === sessionID))),
          "Plan question did not appear",
        )
        expect(request.questions[0].custom).toBe(false)
        if (answers) yield* questions.reply({ requestID: request.id, answers })
        else yield* questions.reject(request.id)
        return yield* Fiber.join(fiber)
      })
      for (const answers of [
        undefined,
        [],
        [[]],
        [[""]],
        [["custom"]],
        [["yes"]],
        [["Yes "]],
        [["Yes", "Yes"]],
        [["Yes", "No"]],
        [["Yes"], ["Yes"]],
        [["Yes"], []],
      ]) {
        const result = yield* answer(answers)
        if (Exit.isSuccess(result)) throw new Error("Unexpected mode switch")
        expect(Cause.squash(result.cause)).toBeInstanceOf(Question.RejectedError)
        expect(yield* sessions.messages({ sessionID })).toHaveLength(1)
      }
      const no = yield* answer([["No"]])
      if (direction === "enter") expect(no).toMatchObject({ value: { metadata: { accepted: false } } })
      if (direction === "exit") expect(Exit.isFailure(no)).toBe(true)
      expect(yield* sessions.messages({ sessionID })).toHaveLength(1)

      const yes = yield* answer([["Yes"]])
      expect(Exit.isSuccess(yes)).toBe(true)
      const messages = yield* sessions.messages({ sessionID })
      expect(messages).toHaveLength(2)
      expect(messages[1].info).toMatchObject({ role: "user", agent: direction === "enter" ? "plan" : "build", model })
      expect(messages[1].parts).toMatchObject([{ type: "text", synthetic: true }])
    }),
  )
}
