import { afterEach, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import type { ModelsDev } from "@trapgaint-ai/core/models-dev"
import type { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { Agent } from "@/agent/agent"
import { Config } from "@/config/config"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { MCP } from "@/mcp"
import { Permission } from "@/permission"
import { Plugin } from "@/plugin"
import { Provider } from "@/provider/provider"
import { MessageID } from "@/session/schema"
import { Session } from "@/session/session"
import { SessionTools } from "@/session/tools"
import { DeferredTools } from "@/tool/deferred"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { TestConfig } from "../fixture/config"
import { bootstrapReplacement, disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(disposeAllInstances)

const providers: Record<string, ModelsDev.Provider> = await Bun.file(
  new URL("./fixtures/models-api.json", import.meta.url),
).json()
const model = Provider.fromModelsDevProvider(providers.openai).models["gpt-5.2"]

function harness(codeMode: boolean, client = "cli", extra = 0) {
  const names = [
    "weather_read",
    "weather_hidden",
    "weather_off",
    ...Array.from({ length: extra }, (_, i) => "service_lookup_" + i),
  ]
  const root = LayerNode.group([
    ToolRegistry.node,
    Agent.node,
    Session.node,
    Permission.node,
    Plugin.node,
    RuntimeFlags.node,
    MCP.node,
    Truncate.node,
  ])
  return testEffect(
    LayerNode.compile(root, [
      bootstrapReplacement,
      [Config.node, TestConfig.layer()],
      [
        RuntimeFlags.node,
        RuntimeFlags.layer({
          client,
          experimentalCodeMode: codeMode,
          experimentalDeferredTools: client === "cli",
          disableWebSearch: true,
        }),
      ],
      [
        MCP.node,
        Layer.mock(MCP.Service, {
          clients: () => Effect.succeed({}),
          tools: () =>
            Effect.succeed(
              Object.fromEntries(
                names.map((name) => [
                  name,
                  {
                    def: { name, description: name, inputSchema: { type: "object", properties: {} } },
                    client: {} as MCP.McpTool["client"],
                  } satisfies MCP.McpTool,
                ]),
              ),
            ),
        }),
      ],
    ]),
  )
}

const resolve = Effect.fnUntraced(function* (
  hideAll = false,
  searchAccess: "allow" | "deny" | "off" = "allow",
  options: { child?: boolean; compacted?: boolean } = {},
) {
  const sessions = yield* Session.Service
  const agents = yield* Agent.Service
  const agent = yield* agents.defaultInfo()
  const parent = options.child ? yield* sessions.create({}) : undefined
  const session = yield* sessions.create({
    parentID: parent?.id,
    permission: [
      { permission: "edit", pattern: "*", action: "deny" },
      { permission: "weather_hidden", pattern: "*", action: "deny" },
      { permission: "tool_search", pattern: "*", action: searchAccess === "deny" ? "deny" : "allow" },
    ],
  })
  yield* Effect.addFinalizer(() => Effect.sync(() => DeferredTools.reset(session.id)))
  const message: SessionV1.User = {
    id: MessageID.ascending(),
    sessionID: session.id,
    role: "user",
    time: { created: 2 },
    agent: agent.name,
    tools: { glob: false, weather_off: false, weather_read: !hideAll, tool_search: searchAccess !== "off" },
    model: { providerID: model.providerID, modelID: model.id },
  }
  const assistant: SessionV1.Assistant = {
    role: "assistant",
    id: MessageID.ascending(),
    parentID: message.id,
    sessionID: session.id,
    mode: "build",
    agent: agent.name,
    cost: 0,
    path: { cwd: session.directory, root: session.directory },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    ...message.model,
    time: { created: 3 },
  }
  const summary: SessionV1.WithParts = {
    info: { ...assistant, id: MessageID.ascending(), summary: true, finish: "stop", time: { created: 1 } },
    parts: [],
  }
  const next = SessionTools.resolve({
    agent: { ...agent, permission: [...agent.permission, { permission: "grep", action: "deny", pattern: "*" }] },
    session,
    model,
    // Compaction can reorder messages, so the last array entry is deliberately older.
    messages: [
      ...(options.compacted ? [summary] : []),
      { info: message, parts: [] },
      { info: { ...message, id: MessageID.ascending(), time: { created: 1 }, tools: {} }, parts: [] },
    ],
    processor: {
      message: assistant,
      startToolCall: () => {},
      updateToolCall: () => Effect.succeed(undefined),
      completeToolCall: () => Effect.void,
    },
    bypassAgentCheck: false,
    promptOps: {
      cancel: () => Effect.void,
      resolvePromptParts: () => Effect.succeed([]),
      prompt: () => Effect.die("unexpected prompt"),
    },
  })
  const tools = yield* next
  const search = tools.tool_search
  const execute = search.execute
  if (!execute) throw new Error("tool_search missing")
  return {
    tools,
    sessionID: session.id,
    next,
    search: (query: string) =>
      Effect.promise(async () =>
        execute(
          { query, limit: 20 },
          {
            toolCallId: "search",
            messages: [],
            abortSignal: new AbortController().signal,
          },
        ),
      ),
  }
})

harness(false).instance("search and deferred hints respect agent, session, turn, and feature restrictions", () =>
  Effect.gen(function* () {
    const turn = yield* resolve()
    expect(turn.tools.tool_search.description).toContain("weather_read")
    expect(turn.tools.tool_search.description).not.toMatch(/weather_hidden|weather_off/)
    expect(turn.tools.weather_read).toBeUndefined()
    expect(turn.tools.workspace_search).toBeUndefined()
    const result = yield* turn.search(
      "select:tool_search,invalid,websearch,edit,write,apply_patch,grep,glob,workspace_search,read,weather_hidden,weather_off,weather_read",
    )
    expect(result).toMatchObject({ metadata: { matched: ["read", "weather_read"], activated: ["weather_read"] } })
    expect(DeferredTools.list(turn.sessionID)).toEqual(["weather_read"])
    expect(yield* turn.search("select:weather_read")).toMatchObject({
      metadata: { matched: ["weather_read"], activated: [] },
    })
  }),
)

const code = harness(true)
code.instance("code mode advertises the execute wrapper and never activates raw MCP names", () =>
  Effect.gen(function* () {
    const turn = yield* resolve()
    expect(turn.tools.tool_search.description).not.toContain("weather_read")
    expect(turn.tools.execute.description).not.toMatch(/weather_hidden|weather_off/)
    expect(yield* turn.search("select:execute,weather_read")).toMatchObject({
      metadata: { matched: ["execute"], activated: [] },
    })
    expect(DeferredTools.list(turn.sessionID)).toEqual([])
  }),
)

code.instance("code mode excludes execute when the last MCP tool is disabled", () =>
  Effect.gen(function* () {
    const turn = yield* resolve(true)
    expect(turn.tools.execute).toBeUndefined()
    expect(yield* turn.search("select:execute,weather_read")).toMatchObject({
      metadata: { matched: [], activated: [] },
    })
  }),
)

const mobile = harness(false, "mobile", 12)
mobile.instance("mobile loads only selected schemas on the following step and keeps sessions separate", () =>
  Effect.gen(function* () {
    const turn = yield* resolve()
    expect(turn.tools.weather_read).toBeUndefined()
    expect(turn.tools.tool_search.description).toContain("13 tools")
    expect(yield* turn.search("select:weather_read")).toMatchObject({ metadata: { activated: ["weather_read"] } })
    const next = yield* turn.next
    expect(next.weather_read).toBeDefined()
    expect(next.service_lookup_0).toBeUndefined()
    expect(next.tool_search.description).not.toContain("weather_read")
    expect((yield* resolve()).tools.weather_read).toBeUndefined()
  }),
)

mobile.instance("only the parent chat can prepare user-facing actions", () =>
  Effect.gen(function* () {
    const parent = yield* resolve()
    expect(parent.tools.create_pdf).toBeDefined()
    expect(parent.tools.set_alarm).toBeDefined()
    expect(parent.tools.history_search).toBeUndefined()
    const compacted = yield* resolve(false, "allow", { compacted: true })
    expect(compacted.tools.history_search).toBeDefined()
    const child = yield* resolve(false, "allow", { child: true, compacted: true })
    expect(child.tools.history_search).toBeUndefined()
    expect(child.tools.create_pdf).toBeUndefined()
    expect(child.tools.set_alarm).toBeUndefined()
    expect(yield* child.search("select:create_pdf,set_alarm,history_search")).toMatchObject({
      metadata: { matched: [] },
    })
  }),
)

mobile.instance("disabled discovery keeps allowed tools callable without exposing hidden tools", () =>
  Effect.gen(function* () {
    for (const access of ["deny", "off"] as const) {
      const turn = yield* resolve(false, access)
      expect(turn.tools.weather_read).toBeDefined()
      expect(turn.tools.weather_hidden).toBeUndefined()
      expect(turn.tools.weather_off).toBeUndefined()
    }
  }),
)

mobile.instance("hidden and disabled tools do not count toward the mobile threshold", () =>
  Effect.gen(function* () {
    const turn = yield* resolve(true)
    expect(turn.tools.service_lookup_0).toBeDefined()
    expect(turn.tools.weather_read).toBeUndefined()
  }),
)

harness(false, "desktop", 48).instance("desktop keeps tools beyond the compact listing searchable", () =>
  Effect.gen(function* () {
    const turn = yield* resolve()
    expect(turn.tools.tool_search.description).toContain("9 more tools")
    expect(turn.tools.tool_search.description).not.toContain("weather_read")
    expect(yield* turn.search("weather")).toMatchObject({ metadata: { activated: ["weather_read"] } })
    expect((yield* turn.next).weather_read).toBeDefined()
  }),
)
