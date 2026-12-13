import { expect } from "bun:test"
import { Cause, Effect, Exit } from "effect"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { PermissionV1 } from "@trapgaint-ai/core/v1/permission"
import { Agent } from "@/agent/agent"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Permission } from "@/permission"
import { MessageID, SessionID } from "@/session/schema"
import { ToolRegistry } from "@/tool/registry"
import { Tool } from "@/tool/tool"
import { bootstrapReplacement } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const root = LayerNode.group([ToolRegistry.node, Agent.node, Permission.node])
function client(name: string) {
  return testEffect(
    LayerNode.compile(root, [[RuntimeFlags.node, RuntimeFlags.layer({ client: name })], bootstrapReplacement]),
  )
}

const mobile = client("mobile")
const desktop = client("desktop")
const cli = client("cli")

const workspace = Effect.fn("test.deviceActions")(function* (name: "build" | "plan") {
  const registry = yield* ToolRegistry.Service
  const agents = yield* Agent.Service
  const permission = yield* Permission.Service
  const agent = yield* agents.get(name)
  const tools = yield* registry.all()
  const sessionID = SessionID.descending()
  const requests: Parameters<Tool.Context["ask"]>[0][] = []
  const context: Tool.Context = {
    sessionID,
    messageID: MessageID.ascending(),
    agent: agent.name,
    abort: new AbortController().signal,
    messages: [],
    metadata: () => Effect.void,
    ask(input) {
      requests.push(input)
      return permission.ask({ ...input, sessionID, ruleset: agent.permission }).pipe(Effect.orDie)
    },
  }
  return {
    requests,
    invoke(id: string, input: unknown) {
      const tool = tools.find((item) => item.id === id)
      if (!tool) throw new Error("Missing tool " + id)
      return tool.execute(input, context)
    },
  }
})

mobile.instance("Build prepares a PDF and an alarm for user review after separate permission checks", () =>
  Effect.gen(function* () {
    const build = yield* workspace("build")
    const pdf = yield* build.invoke("create_pdf", { title: "旅行", content: "Day one\n東京" })
    const alarm = yield* build.invoke("set_alarm", { hour: 0, minute: 5, label: "Leave for the airport" })

    expect(build.requests).toEqual([
      { permission: "create_pdf", patterns: ["*"], always: ["*"], metadata: { title: "旅行" } },
      { permission: "set_alarm", patterns: ["*"], always: ["*"], metadata: { time: "00:05" } },
    ])
    expect(pdf).toMatchObject({ title: "旅行", metadata: { action: "create_pdf" } })
    expect(pdf.output).toContain("Save PDF")
    expect(alarm).toMatchObject({ title: "00:05", metadata: { action: "set_alarm" } })
    expect(alarm.output).toContain("Open Clock")
  }),
)

desktop.instance("desktop offers PDF export and omits the Android alarm tool", () =>
  Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service
    expect(yield* registry.ids()).not.toContain("set_alarm")
    const build = yield* workspace("build")
    const pdf = yield* build.invoke("create_pdf", { title: "A".repeat(120), content: "a".repeat(60_000) })
    expect(pdf.metadata.action).toBe("create_pdf")
  }),
)

cli.instance("CLI omits both device actions", () =>
  Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service
    const ids = yield* registry.ids()
    expect(ids).not.toContain("create_pdf")
    expect(ids).not.toContain("set_alarm")
  }),
)

mobile.instance("invalid PDF and alarm inputs fail before asking for permission", () =>
  Effect.gen(function* () {
    const build = yield* workspace("build")
    const invalid = [
      ["create_pdf", { title: " ", content: "Document" }],
      ["create_pdf", { title: "Title", content: "\n\t" }],
      ["create_pdf", { title: "A".repeat(121), content: "Document" }],
      ["create_pdf", { title: "Title", content: "a".repeat(60_001) }],
      ["set_alarm", { hour: -1, minute: 0 }],
      ["set_alarm", { hour: 24, minute: 0 }],
      ["set_alarm", { hour: 6.5, minute: 0 }],
      ["set_alarm", { hour: 7, minute: -1 }],
      ["set_alarm", { hour: 7, minute: 60 }],
      ["set_alarm", { hour: 7, minute: 1.5 }],
      ["set_alarm", { hour: 7, minute: 30, label: "A".repeat(121) }],
    ] as const
    for (const [id, input] of invalid) {
      const result = yield* Effect.exit(build.invoke(id, input))
      if (Exit.isSuccess(result)) throw new Error(id + " accepted invalid input")
      expect(Cause.squash(result.cause)).toBeInstanceOf(Tool.InvalidArgumentsError)
    }
    expect(build.requests).toHaveLength(0)
  }),
)

mobile.instance("Plan denies both device actions even if a call reaches execution", () =>
  Effect.gen(function* () {
    const plan = yield* workspace("plan")
    for (const action of [
      plan.invoke("create_pdf", { title: "Notes", content: "Hello" }),
      plan.invoke("set_alarm", { hour: 23, minute: 59 }),
    ]) {
      const result = yield* Effect.exit(action)
      if (Exit.isSuccess(result)) throw new Error("Plan unexpectedly allowed a device action")
      expect(Cause.squash(result.cause)).toBeInstanceOf(PermissionV1.DeniedError)
    }
  }),
)
