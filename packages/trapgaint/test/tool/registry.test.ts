import { afterEach, describe, expect } from "bun:test"
import path from "path"
import fs from "fs/promises"
import { fileURLToPath, pathToFileURL } from "url"
import { Effect, Layer, Result, Schema } from "effect"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { ToolRegistry } from "@/tool/registry"
import { Tool } from "@/tool/tool"
import { bootstrapReplacement, disposeAllInstances, TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { TestConfig } from "../fixture/config"
import { Config } from "@/config/config"
import { Plugin } from "@/plugin"
import { Agent } from "@/agent/agent"
import { InstanceState } from "@/effect/instance-state"

import { ToolJsonSchema } from "@/tool/json-schema"
import { MessageID, SessionID } from "@/session/schema"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { MCP } from "@/mcp"
import type { Tool as MCPToolDef } from "@modelcontextprotocol/sdk/types.js"

const configLayer = TestConfig.layer({
  directories: () => InstanceState.directory.pipe(Effect.map((dir) => [path.join(dir, ".trapgaint")])),
})

// Fake Plugin.Service that returns a single plugin whose `tool` map contains
// one definition with `args: undefined`. Used to exercise the plugin entry
// point of `fromPlugin` for the #27451 / #27630 regression.
const brokenPluginLayer = Layer.succeed(
  Plugin.Service,
  Plugin.Service.of({
    init: () => Effect.void,
    trigger: ((_name: unknown, _input: unknown, output: unknown) =>
      Effect.succeed(output)) as Plugin.Interface["trigger"],
    list: () =>
      Effect.succeed([
        {
          tool: {
            broken_plugin_tool: {
              description: "plugin tool with missing args",
              args: undefined as unknown as Record<string, never>,
              execute: async () => "ok",
            },
          },
        },
      ]),
  }),
)

const root = LayerNode.group([ToolRegistry.node, Agent.node])
const replacements = [
  [Config.node, configLayer],
  [RuntimeFlags.node, RuntimeFlags.layer()],
  bootstrapReplacement,
] as const

const it = testEffect(LayerNode.compile(root, replacements))
const desktop = testEffect(
  LayerNode.compile(root, [
    [Config.node, configLayer],
    [RuntimeFlags.node, RuntimeFlags.layer({ client: "desktop" })],
    bootstrapReplacement,
  ]),
)
const withCodeMode = testEffect(
  LayerNode.compile(root, [
    [Config.node, configLayer],
    [RuntimeFlags.node, RuntimeFlags.layer({ experimentalCodeMode: true })],
    bootstrapReplacement,
    [
      MCP.node,
      Layer.mock(MCP.Service, {
        tools: () =>
          Effect.succeed({
            weather_current: {
              def: {
                name: "current",
                description: "current weather",
                inputSchema: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
              } as MCPToolDef,
              client: {} as MCP.McpTool["client"],
            },
          }),
        clients: () => Effect.succeed({ weather: {} as any }),
      }),
    ],
  ]),
)
const withEmptyCodeMode = testEffect(
  LayerNode.compile(root, [
    [Config.node, configLayer],
    [RuntimeFlags.node, RuntimeFlags.layer({ experimentalCodeMode: true })],
    bootstrapReplacement,
    [
      MCP.node,
      Layer.mock(MCP.Service, {
        tools: () => Effect.succeed({}),
        clients: () => Effect.succeed({}),
      }),
    ],
  ]),
)
const withBrokenPlugin = testEffect(LayerNode.compile(root, [...replacements, [Plugin.node, brokenPluginLayer]]))

/** Every flag that gates a tool, on at once: the rollout rule is that a tool which
 *  changes something outside the transcript is opt-in, and the only way to check that
 *  the gate is wired rather than the tool being missing is to turn the gate on. */
const withEverything = testEffect(
  LayerNode.compile(root, [
    [Config.node, configLayer],
    [
      RuntimeFlags.node,
      RuntimeFlags.layer({
        experimentalMcpAuth: true,
        experimentalWorktreeTools: true,
        experimentalTaskBoard: true,
        experimentalMemoryTool: true,
        experimentalSendMessage: true,
        experimentalCompactTool: true,
        experimentalScheduleTool: true,
        experimentalBackgroundSubagents: true,
        experimentalNotebookTool: true,
        experimentalUnifiedExec: true,
        experimentalPlanMode: true,
        experimentalRequestPermissions: true,
        experimentalPreviewTools: true,
      }),
    ],
    bootstrapReplacement,
  ]),
)

/** Read-only: they answer questions and touch nothing, so they ship on by default. */
const READONLY = ["list_mcp_resources", "read_mcp_resource", "agent_list", "task_output"]
/** Everything that writes disk, spawns a prompt, moves git around, starts an OAuth
 *  flow, widens what the session is allowed to do, or throws context away. Each one is
 *  behind its own flag. */
const GATED = [
  "mcp_auth",
  "task_stop",
  "enter_worktree",
  "exit_worktree",
  "task_create",
  "task_get",
  "task_list",
  "task_update",
  "memory",
  "send_message",
  "new_context_window",
  "schedule_cron",
  "notebook_edit",
  "unified_exec",
  "plan_enter",
  "request_permissions",
  // The preview suite, read-only members included: they are gated together because
  // none of them can answer anything until `preview_start` has run a dev server.
  "preview_start",
  "preview_stop",
  "preview_list",
  "preview_resize",
  "preview_screenshot",
  "preview_snapshot",
  "preview_inspect",
  "preview_click",
  "preview_fill",
  "preview_eval",
  "preview_console_logs",
  "preview_logs",
  "preview_network",
]

/** The point of the parity test below: one of these must not get a different toolbox
 *  than another. `gpt-5-codex` and the custom entries matter most -- the old rule keyed
 *  off `modelID.includes("gpt-")`, so a user's own model called `my-gpt-4o-proxy` silently
 *  lost `edit` and `write`. */
const MODELS: [ProviderV2.ID, string][] = [
  [ProviderV2.ID.anthropic, "claude-opus-4-7"],
  [ProviderV2.ID.openai, "gpt-5-codex"],
  [ProviderV2.ID.openai, "gpt-4o"],
  [ProviderV2.ID.openai, "gpt-oss-120b"],
  [ProviderV2.ID.trapgaint, "grok-code-fast-1"],
  [ProviderV2.ID.google, "gemini-2.5-pro"],
  [ProviderV2.ID.openrouter, "some-vendor/house-model-v3"],
  [ProviderV2.ID.openai, "my-gpt-4o-proxy"],
]

afterEach(async () => {
  await disposeAllInstances()
})

describe("tool.registry", () => {
  it.instance("exposes the read-only tools without any flag", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()

      for (const id of READONLY) expect(ids).toContain(id)
    }),
  )

  it.instance("keeps every state-changing tool behind its own flag", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()

      for (const id of [...GATED, "plan_exit"]) expect(ids).not.toContain(id)
    }),
  )

  desktop.instance("offers plan approval only to an enabled desktop Plan agent", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const agents = yield* Agent.Service
      const input = {
        providerID: ProviderV2.ID.trapgaint,
        modelID: ModelV2.ID.make("test"),
        agent: yield* agents.get("plan"),
      }
      const plan = yield* registry.tools(input)
      expect(plan.find((tool) => tool.id === "plan_exit")?.description).toContain("chat")
      expect(plan.some((tool) => tool.id === "plan_enter")).toBe(false)
      for (const tools of [
        yield* registry.tools({ ...input, agent: yield* agents.get("build") }),
        yield* registry.tools({ ...input, enabled: { plan_exit: false } }),
        yield* registry.tools({ ...input, permission: [{ permission: "plan_exit", pattern: "*", action: "deny" }] }),
      ]) {
        expect(tools.some((tool) => tool.id === "plan_exit")).toBe(false)
      }
    }),
  )

  desktop.instance("only offers download when the agent can fetch and save files", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const agents = yield* Agent.Service
      const input = {
        providerID: ProviderV2.ID.trapgaint,
        modelID: ModelV2.ID.make("test"),
        agent: yield* agents.get("build"),
      }
      const offered = Effect.fnUntraced(function* (options: Parameters<typeof registry.tools>[0]) {
        const tools = yield* registry.tools(options)
        return tools.some((tool) => tool.id === "download")
      })
      expect(yield* offered(input)).toBe(true)
      expect(yield* offered({ ...input, agent: yield* agents.get("plan") })).toBe(false)
      expect(yield* offered({ ...input, agent: yield* agents.get("explore") })).toBe(false)
      for (const permission of ["download", "edit", "webfetch"]) {
        expect(yield* offered({ ...input, permission: [{ permission, pattern: "*", action: "deny" }] })).toBe(false)
      }
      for (const id of ["download", "edit", "write", "webfetch"]) {
        expect(yield* offered({ ...input, enabled: { [id]: false } })).toBe(false)
      }
      expect(yield* offered({ ...input, enabled: { bash: false, websearch: false } })).toBe(true)
    }),
  )

  withEverything.instance("exposes the gated tools once their flags are on", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const agents = yield* Agent.Service
      const ids = yield* registry.ids()
      const tools = yield* registry.tools({
        providerID: ProviderV2.ID.trapgaint,
        modelID: ModelV2.ID.make("test"),
        agent: yield* agents.defaultInfo(),
      })

      for (const id of [...GATED, ...READONLY, "plan_exit"]) expect(ids).toContain(id)
      // A registered tool that never reaches a request is not a tool the model has.
      // `plan_enter` is the exception: the build agent is allowed it, but the plan
      // agent is the one that owns `plan_exit`, and neither ships both.
      for (const id of [...READONLY, "memory", "schedule_cron", "task_create"])
        expect(tools.map((tool) => tool.id)).toContain(id)
    }),
  )

  // A tool the model cannot understand is worse than one it does not have: an empty
  // description or a missing schema turns into a call the model guesses at.
  withEverything.instance("gives every new tool a description and a schema", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const added = new Set([...READONLY, ...GATED])
      const tools = (yield* registry.all()).filter((tool) => added.has(tool.id))

      expect(tools.length).toBe(added.size)
      for (const tool of tools) {
        expect(tool.description?.trim(), `${tool.id} has no description`).toBeTruthy()
        expect(ToolJsonSchema.fromTool(tool), `${tool.id} has no schema`).toMatchObject({ type: "object" })
      }
    }),
  )

  // "Same behaviour for every model" starts here. The tool set a request carries must
  // not depend on which model is answering it: GPT models used to trade `edit` and
  // `write` for `apply_patch` while everyone else got the inverse, so one prompt drove
  // two different agents depending on the picker -- and any custom model whose id
  // happened to contain "gpt-" inherited a rule nobody chose for it.
  it.instance("hands every model the same tools", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const agents = yield* Agent.Service
      const agent = yield* agents.defaultInfo()

      const sets = yield* Effect.forEach(MODELS, ([providerID, modelID]) =>
        registry
          .tools({ providerID, modelID: ModelV2.ID.make(modelID), agent })
          .pipe(Effect.map((tools) => tools.map((tool) => tool.id).toSorted())),
      )

      const reference = sets[0] ?? []
      expect(reference.length).toBeGreaterThan(0)
      for (const [index, ids] of sets.entries()) {
        expect(ids, `${MODELS[index]?.[0]}/${MODELS[index]?.[1]} has a different toolbox`).toEqual(reference)
      }
      // All three editing tools reach every model, and web search no longer depends on
      // whose API key is in use.
      for (const id of ["edit", "write", "apply_patch", "websearch", "webfetch", "download", "workspace_search"])
        expect(reference).toContain(id)
    }),
  )

  // Same tools is only half of it: the same tool has to read the same way. `task` is the
  // one whose surface is assembled at init from runtime flags, so it is the one that could
  // plausibly drift -- a model-specific `model` argument or a trimmed description would
  // mean two different fan-out contracts behind one tool name.
  it.instance("describes the task tool identically to every model", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const agents = yield* Agent.Service
      const agent = yield* agents.defaultInfo()

      const shapes = yield* Effect.forEach(MODELS, ([providerID, modelID]) =>
        registry.tools({ providerID, modelID: ModelV2.ID.make(modelID), agent }).pipe(
          Effect.map((tools) => {
            const task = tools.find((tool) => tool.id === "task")
            return { description: task?.description ?? "", schema: task ? ToolJsonSchema.fromTool(task) : undefined }
          }),
        ),
      )

      const reference = shapes[0]
      expect(reference?.description).toContain("subagent_type")
      expect(reference?.schema).toMatchObject({ properties: { model: { type: "string" } } })
      for (const [index, shape] of shapes.entries()) {
        const label = `${MODELS[index]?.[0]}/${MODELS[index]?.[1]}`
        expect(shape.description, `${label} sees a different task description`).toBe(reference?.description ?? "")
        expect(shape.schema, `${label} sees a different task schema`).toEqual(reference?.schema)
      }
    }),
  )

  it.instance("does not expose task_status", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()

      expect(ids).not.toContain("task_status")
    }),
  )

  it.instance("does not expose execute unless code mode is enabled", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()

      expect(ids).not.toContain("execute")
    }),
  )

  withCodeMode.instance("exposes execute when code mode is enabled", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const agents = yield* Agent.Service
      const ids = yield* registry.ids()
      const tools = yield* registry.tools({
        providerID: ProviderV2.ID.trapgaint,
        modelID: ModelV2.ID.make("test"),
        agent: yield* agents.defaultInfo(),
      })
      const execute = tools.find((tool) => tool.id === "execute")

      expect(ids).toContain("execute")
      expect(tools.map((tool) => tool.id)).toContain("execute")
      expect(execute?.description).toContain("tools.weather.current(input: {\n  city: string,\n})")
    }),
  )

  withEmptyCodeMode.instance("does not expose execute when code mode has no visible tools", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const agents = yield* Agent.Service
      const tools = yield* registry.tools({
        providerID: ProviderV2.ID.trapgaint,
        modelID: ModelV2.ID.make("test"),
        agent: yield* agents.defaultInfo(),
      })

      expect(tools.map((tool) => tool.id)).not.toContain("execute")
    }),
  )

  it.instance("hides task background parameter unless experimental background subagents are enabled", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const agent = yield* Agent.Service
      const build = yield* agent.get("build")
      if (!build) throw new Error("build agent not found")
      const task = (yield* registry.tools({
        providerID: ProviderV2.ID.trapgaint,
        modelID: ModelV2.ID.make("test"),
        agent: build,
      })).find((tool) => tool.id === "task")

      expect(task?.jsonSchema).toBeDefined()
      expect((task?.jsonSchema?.properties as Record<string, unknown> | undefined)?.background).toBeUndefined()
    }),
  )

  it.instance("loads tools from .trapgaint/tool (singular)", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const trapgaint = path.join(test.directory, ".trapgaint")
      const tool = path.join(trapgaint, "tool")
      yield* Effect.promise(() => fs.mkdir(tool, { recursive: true }))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(tool, "hello.ts"),
          [
            "export default {",
            "  description: 'hello tool',",
            "  args: {},",
            "  execute: async () => {",
            "    return 'hello world'",
            "  },",
            "}",
            "",
          ].join("\n"),
        ),
      )
      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()
      expect(ids).toContain("hello")
    }),
  )

  it.instance("ignores non-tool exports in .trapgaint/tool files", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const tool = path.join(test.directory, ".trapgaint", "tool")
      yield* Effect.promise(() => fs.mkdir(tool, { recursive: true }))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(tool, "mixed.ts"),
          [
            "export const helper = 'not a tool'",
            "export default {",
            "  description: 'mixed tool',",
            "  args: {},",
            "  execute: async () => 'ok',",
            "}",
            "",
          ].join("\n"),
        ),
      )

      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()
      expect(ids).toContain("mixed")
      expect(ids).not.toContain("mixed_helper")
    }),
  )

  // Regression for #27451 / #27630: a custom tool that omits `args` must not
  // crash registry initialization with
  // `Object.entries requires that input parameter not be null or undefined`.
  // Pre-1.14.49 the code path was `z.object(def.args)`, and `z.object(undefined)`
  // silently produced an empty schema — so the tool registered as no-args.
  // Preserve that tolerance.
  it.instance("tolerates a custom tool exporting null/undefined args (no-args fallback)", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const tool = path.join(test.directory, ".trapgaint", "tool")
      yield* Effect.promise(() => fs.mkdir(tool, { recursive: true }))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(tool, "noargs.ts"),
          [
            "export default {",
            "  description: 'tool with no args',",
            "  args: undefined,",
            "  execute: async () => 'ok',",
            "}",
            "",
          ].join("\n"),
        ),
      )

      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()
      // Built-in tools must still load — a single malformed custom tool must
      // not poison the whole registry.
      expect(ids).toContain("read")
      const loaded = (yield* registry.all()).find((t) => t.id === "noargs")
      if (!loaded) throw new Error("noargs tool was not loaded")
      expect(loaded.jsonSchema).toMatchObject({ type: "object", properties: {} })
    }),
  )

  // Same regression, plugin entry point. The original reports (#27451, #27630)
  // came in through `plugin.list()` — `oh-my-opencode` was registering a tool
  // with `args: undefined` and crashing every message submit. The file-scan
  // and plugin-list loops both funnel through `fromPlugin`, but covering both
  // entry points means a future refactor that splits them won't silently lose
  // protection.
  withBrokenPlugin.instance("tolerates a plugin tool registered with null/undefined args", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()
      expect(ids).toContain("read")
      expect(ids).toContain("broken_plugin_tool")
    }),
  )

  it.instance("loads tools from .trapgaint/tools (plural)", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const trapgaint = path.join(test.directory, ".trapgaint")
      const tools = path.join(trapgaint, "tools")
      yield* Effect.promise(() => fs.mkdir(tools, { recursive: true }))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(tools, "hello.ts"),
          [
            "export default {",
            "  description: 'hello tool',",
            "  args: {},",
            "  execute: async () => {",
            "    return 'hello world'",
            "  },",
            "}",
            "",
          ].join("\n"),
        ),
      )
      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()
      expect(ids).toContain("hello")
    }),
  )

  it.instance("loads Zod-schema custom tools with JSON Schema and validation", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const customTools = path.join(test.directory, ".trapgaint", "tools")
      const pluginTool = pathToFileURL(path.resolve(import.meta.dir, "../../../plugin/src/tool.ts")).href
      yield* Effect.promise(() => fs.mkdir(customTools, { recursive: true }))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(customTools, "sql.ts"),
          [
            `import { tool } from ${JSON.stringify(pluginTool)}`,
            "export default tool({",
            "  description: 'query database',",
            "  args: { query: tool.schema.string().describe('SQL query to execute') },",
            "  execute: async ({ query }) => query,",
            "})",
            "",
          ].join("\n"),
        ),
      )

      const registry = yield* ToolRegistry.Service
      const loaded = (yield* registry.all()).find((tool) => tool.id === "sql")
      if (!loaded) throw new Error("custom sql tool was not loaded")
      expect(loaded?.jsonSchema).toMatchObject({
        type: "object",
        properties: {
          query: { type: "string", description: "SQL query to execute" },
        },
        required: ["query"],
      })
      expect(Result.isSuccess(Schema.decodeUnknownResult(loaded.parameters)({ query: "select 1" }))).toBe(true)
      expect(Result.isSuccess(Schema.decodeUnknownResult(loaded.parameters)({}))).toBe(false)

      const agents = yield* Agent.Service
      const promptTools = yield* registry.tools({
        providerID: ProviderV2.ID.trapgaint,
        modelID: ModelV2.ID.make("test"),
        agent: yield* agents.defaultInfo(),
      })
      const promptTool = promptTools.find((tool) => tool.id === "sql")
      if (!promptTool) throw new Error("custom sql tool was not returned for prompts")
      expect(ToolJsonSchema.fromTool(promptTool)).toMatchObject({
        properties: {
          query: { type: "string", description: "SQL query to execute" },
        },
        required: ["query"],
      })
    }),
  )

  it.instance("skips custom tool files that fail to load instead of failing the whole registry", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const customTools = path.join(test.directory, ".trapgaint", "tools")
      const pluginTool = pathToFileURL(path.resolve(import.meta.dir, "../../../plugin/src/tool.ts")).href
      yield* Effect.promise(() => fs.mkdir(customTools, { recursive: true }))

      // An unresolvable import is what a user tool hits whenever one of its dependencies is
      // missing. This used to reject out of `Effect.promise`, i.e. surface as a defect that killed
      // the fiber building the registry -- and because the registry is built on the first prompt,
      // the session then produced no tools, no model request and no answer at all.
      yield* Effect.promise(() =>
        Bun.write(
          path.join(customTools, "unresolvable.ts"),
          ['import { tool } from "@trapgaint-nonexistent-scope/missing"', "export default tool({})", ""].join("\n"),
        ),
      )
      yield* Effect.promise(() =>
        Bun.write(path.join(customTools, "exploding.ts"), ["throw new Error('boom at module scope')", ""].join("\n")),
      )
      yield* Effect.promise(() =>
        Bun.write(
          path.join(customTools, "healthy.ts"),
          [
            `import { tool } from ${JSON.stringify(pluginTool)}`,
            "export default tool({",
            "  description: 'loads fine',",
            "  args: {},",
            "  execute: async () => 'ok',",
            "})",
            "",
          ].join("\n"),
        ),
      )

      // Resolving at all is the regression: previously this never returned.
      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()
      expect(ids).toContain("healthy")
      expect(ids).not.toContain("unresolvable")
      expect(ids).not.toContain("exploding")
    }),
  )

  it.instance(
    "preserves Zod arg descriptions from older config-scoped plugin packages",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const trapgaint = path.join(test.directory, ".trapgaint")
        const customTools = path.join(trapgaint, "tools")
        const plugin = path.join(trapgaint, "node_modules", "@trapgaint-ai", "plugin")
        yield* Effect.promise(() => fs.mkdir(path.join(plugin, "dist"), { recursive: true }))
        yield* Effect.promise(() => fs.mkdir(customTools, { recursive: true }))
        yield* Effect.promise(() =>
          fs.cp(path.dirname(fileURLToPath(import.meta.resolve("zod"))), path.join(trapgaint, "node_modules", "zod"), {
            dereference: true,
            recursive: true,
          }),
        )
        yield* Effect.promise(() =>
          Bun.write(
            path.join(plugin, "package.json"),
            JSON.stringify({ name: "@trapgaint-ai/plugin", type: "module", exports: { ".": "./dist/index.js" } }),
          ),
        )
        yield* Effect.promise(() =>
          Bun.write(
            path.join(plugin, "dist", "index.js"),
            [
              "import { z } from 'zod'",
              "export function tool(input) {",
              "  return input",
              "}",
              "tool.schema = z",
              "",
            ].join("\n"),
          ),
        )
        yield* Effect.promise(() =>
          Bun.write(
            path.join(customTools, "addition.ts"),
            [
              'import { tool } from "@trapgaint-ai/plugin"',
              "export default tool({",
              "  description: 'Use this tool to add two numbers and return their sum.',",
              "  args: {",
              "    left: tool.schema.number().describe('The first number to add'),",
              "    right: tool.schema.number().describe('The second number to add'),",
              "  },",
              "  execute: async (args) => `${args.left} + ${args.right} = ${args.left + args.right}`,",
              "})",
              "",
            ].join("\n"),
          ),
        )

        const registry = yield* ToolRegistry.Service
        const loaded = (yield* registry.all()).find((tool) => tool.id === "addition")
        if (!loaded) throw new Error("custom addition tool was not loaded")

        expect(ToolJsonSchema.fromTool(loaded)).toMatchObject({
          properties: {
            left: { type: "number", description: "The first number to add" },
            right: { type: "number", description: "The second number to add" },
          },
        })
      }),
    20_000,
  )

  it.instance("preserves attachments from structured custom tool results", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const customTools = path.join(test.directory, ".trapgaint", "tools")
      const pluginTool = pathToFileURL(path.resolve(import.meta.dir, "../../../plugin/src/tool.ts")).href
      yield* Effect.promise(() => fs.mkdir(customTools, { recursive: true }))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(customTools, "image.ts"),
          [
            `import { tool } from ${JSON.stringify(pluginTool)}`,
            "export default tool({",
            "  description: 'image tool',",
            "  args: {},",
            "  execute: async () => ({",
            "    output: 'here is an image',",
            "    attachments: [{ type: 'file', mime: 'image/png', filename: 'picture.png', url: 'data:image/png;base64,AAAA' }],",
            "  }),",
            "})",
            "",
          ].join("\n"),
        ),
      )

      const registry = yield* ToolRegistry.Service
      const loaded = (yield* registry.all()).find((tool) => tool.id === "image")
      if (!loaded) throw new Error("custom image tool was not loaded")
      const agents = yield* Agent.Service
      const result = yield* loaded.execute({}, {
        sessionID: SessionID.make("ses_test"),
        messageID: MessageID.make("msg_test"),
        agent: (yield* agents.defaultInfo()).name,
        abort: new AbortController().signal,
        messages: [],
        metadata: () => Effect.void,
        ask: () => Effect.void,
      } satisfies Tool.Context)

      expect(result.output).toBe("here is an image")
      expect(result.attachments).toEqual([
        { type: "file", mime: "image/png", filename: "picture.png", url: "data:image/png;base64,AAAA" },
      ])
    }),
  )

  it.instance("loads legacy JSON-schema-shaped custom tools with wire schema", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const tools = path.join(test.directory, ".trapgaint", "tools")
      yield* Effect.promise(() => fs.mkdir(tools, { recursive: true }))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(tools, "legacy.ts"),
          [
            "export default {",
            "  description: 'legacy schema tool',",
            "  args: { text: { type: 'string', description: 'Text to render' } },",
            "  execute: async ({ text }) => text,",
            "}",
            "",
          ].join("\n"),
        ),
      )

      const registry = yield* ToolRegistry.Service
      const loaded = (yield* registry.all()).find((tool) => tool.id === "legacy")
      if (!loaded) throw new Error("legacy custom tool was not loaded")
      expect(ToolJsonSchema.fromTool(loaded)).toMatchObject({
        type: "object",
        properties: {
          text: { type: "string", description: "Text to render" },
        },
        required: ["text"],
      })
    }),
  )

  it.instance("loads tools with external dependencies without crashing", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const trapgaint = path.join(test.directory, ".trapgaint")
      const tools = path.join(trapgaint, "tools")
      yield* Effect.promise(() => fs.mkdir(tools, { recursive: true }))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(trapgaint, "package.json"),
          JSON.stringify({
            name: "custom-tools",
            dependencies: {
              "@trapgaint-ai/plugin": "^0.0.0",
              cowsay: "^1.6.0",
            },
          }),
        ),
      )
      yield* Effect.promise(() =>
        Bun.write(
          path.join(trapgaint, "package-lock.json"),
          JSON.stringify({
            name: "custom-tools",
            lockfileVersion: 3,
            packages: {
              "": {
                dependencies: {
                  "@trapgaint-ai/plugin": "^0.0.0",
                  cowsay: "^1.6.0",
                },
              },
            },
          }),
        ),
      )

      const cowsay = path.join(trapgaint, "node_modules", "cowsay")
      yield* Effect.promise(() => fs.mkdir(cowsay, { recursive: true }))
      yield* Effect.promise(() =>
        Bun.write(
          path.join(cowsay, "package.json"),
          JSON.stringify({
            name: "cowsay",
            type: "module",
            exports: "./index.js",
          }),
        ),
      )
      yield* Effect.promise(() =>
        Bun.write(
          path.join(cowsay, "index.js"),
          ["export function say({ text }) {", "  return `moo ${text}`", "}", ""].join("\n"),
        ),
      )
      yield* Effect.promise(() =>
        Bun.write(
          path.join(tools, "cowsay.ts"),
          [
            "import { say } from 'cowsay'",
            "export default {",
            "  description: 'tool that imports cowsay at top level',",
            "  args: { text: { type: 'string' } },",
            "  execute: async ({ text }: { text: string }) => {",
            "    return say({ text })",
            "  },",
            "}",
            "",
          ].join("\n"),
        ),
      )
      const registry = yield* ToolRegistry.Service
      const ids = yield* registry.ids()
      expect(ids).toContain("cowsay")
    }),
  )
})
