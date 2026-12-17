import { expect } from "bun:test"
import { Cause, Effect, Exit, Fiber } from "effect"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { Ripgrep } from "@trapgaint-ai/core/ripgrep"
import { SessionProjector } from "@trapgaint-ai/core/session/projector"
import { Agent } from "@/agent/agent"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Provider } from "@/provider/provider"
import { Question } from "@/question"
import { SessionPrompt } from "@/session/prompt"
import { MessageID } from "@/session/schema"
import { Session } from "@/session/session"
import { PlanEnterTool, PlanExitTool } from "@/tool/plan"
import type { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { bootstrapReplacement, provideTmpdirServer } from "../fixture/fixture"
import { pollWithTimeout, testEffect } from "../lib/effect"
import { reply, TestLLMServer } from "../lib/llm-server"
import { testProviderConfig } from "../lib/test-provider"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      SessionProjector.node,
      Session.node,
      Question.node,
      Provider.node,
      Agent.node,
      Truncate.node,
      RuntimeFlags.node,
    ]),
    [bootstrapReplacement, [RuntimeFlags.node, RuntimeFlags.layer({ client: "cli", experimentalPlanMode: true })]],
  ),
)

for (const client of ["desktop", "mobile"]) {
const workbench = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      SessionPrompt.node,
      Session.node,
      Question.node,
      SessionProjector.node,
      Ripgrep.node,
      CrossSpawnSpawner.node,
      LayerNode.make({ service: TestLLMServer, layer: TestLLMServer.layer, deps: [] }),
    ]),
    [bootstrapReplacement, [RuntimeFlags.node, RuntimeFlags.layer({ client })]],
  ),
)

for (const choice of ["Yes", "No", "stale", "revoked"]) {
  workbench.live(client + " Plan approval with " + choice, () =>
    provideTmpdirServer(
      Effect.fnUntraced(function* ({ llm }) {
        const prompt = yield* SessionPrompt.Service
        const sessions = yield* Session.Service
        const questions = yield* Question.Service
        const session = yield* sessions.create({ title: "Plan approval" })
        const task = "Save the report from https://example.org/reports?id=5 to my workspace."
        const plan = "I will fetch the report and verify its contents."
        yield* llm.push(reply().text(plan).tool("plan_exit", {}))
        yield* llm.text("The work is complete.")
        const run = yield* prompt
          .prompt({
            sessionID: session.id,
            agent: "plan",
            parts: [{ type: "text", text: task }],
            variant: "high",
            tools: { bash: false },
          })
          .pipe(Effect.forkScoped)
        const request = yield* pollWithTimeout(
          questions.list().pipe(Effect.map((items) => items.find((item) => item.sessionID === session.id))),
          "Missing desktop plan approval",
        )
        expect(request.questions[0]).toMatchObject({ custom: false, header: "Switch to Agent" })
        expect(request.questions[0].question).toContain("this chat")
        expect((yield* sessions.get(session.id)).agent).toBe("plan")
        expect(yield* llm.calls).toBe(1)
        if (choice === "stale") {
          yield* prompt.prompt({
            sessionID: session.id,
            agent: "plan",
            parts: [{ type: "text", text: "Wait, revise the plan first." }],
            noReply: true,
          })
        }
        if (choice === "revoked") {
          yield* sessions.setPermission({
            sessionID: session.id,
            permission: [{ permission: "plan_exit", pattern: "*", action: "deny" }],
          })
        }
        yield* questions.reply({ requestID: request.id, answers: [[choice === "No" ? "No" : "Yes"]] })
        const result = yield* Fiber.join(run)
        const history = yield* sessions.messages({ sessionID: session.id })
        const current = yield* sessions.get(session.id)
        if (choice !== "Yes") {
          expect(current.agent).toBe("plan")
          expect(history.some((message) => message.info.agent === "build")).toBe(false)
          return
        }
        expect(current).toMatchObject({
          agent: "build",
          model: { id: "test-model", providerID: "test", variant: "high" },
        })
        expect(result.info).toMatchObject({ role: "assistant", agent: "build" })
        const turn = history.find((message) => message.info.agent === "build" && message.info.role === "user")
        expect(turn?.parts).toMatchObject([{ type: "text", synthetic: true, metadata: { planExit: true } }])
        expect(turn?.info).toMatchObject({ tools: { bash: false } })
        const exit = history
          .flatMap((message) => message.parts)
          .find((part) => part.type === "tool" && part.tool === "plan_exit")
        expect(exit).toMatchObject({ state: { status: "completed", metadata: { accepted: true } } })
        const hits = yield* llm.hits
        expect(hits).toHaveLength(2)
        const next = JSON.stringify(hits[1].body.messages)
        expect(next).toContain(task)
        expect(next).toContain(plan)
        expect(next).toContain("mode has changed from plan to build")
        expect(next).not.toContain("The plan at")
        expect(next).not.toContain("Wait for further instructions")
        expect(JSON.stringify(hits[1].body.tools)).not.toContain('"name":"plan_exit"')
      }),
      { config: (url) => ({ ...testProviderConfig(url), model: "test/test-model" }) },
    ),
  )
}

}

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
