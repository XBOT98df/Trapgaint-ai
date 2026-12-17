import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { httpClient } from "@trapgaint-ai/core/effect/app-node-platform"
import { Ripgrep } from "@trapgaint-ai/core/ripgrep"
import { canExitPlan, PlanEnterTool, PlanExitTool } from "./plan"
import { Session } from "@/session/session"
import { CreatePdfTool, SetAlarmTool } from "./device-actions"
import { QuestionTool } from "./question"
import { ShellTool } from "./shell"
import { EditTool } from "./edit"
import { GlobTool } from "./glob"
import { GrepTool } from "./grep"
import { WorkspaceSearchTool } from "./workspace-search"
import { ReadTool } from "./read"
import { TaskTool } from "./task"
import { Database } from "@trapgaint-ai/core/database/database"
import { TodoWriteTool } from "./todo"
import { WebFetchTool } from "./webfetch"
import { DownloadTool } from "./download"
import { WriteTool } from "./write"
import { InvalidTool } from "./invalid"
import { SkillTool } from "./skill"
import { ContextTool } from "./context"
import { HistorySearchTool } from "./history-search"
import { CurrentTimeTool } from "./current-time"
import { SleepTool } from "./sleep"
import { NotebookEditTool } from "./notebook"
import { UnifiedExecTool } from "./unified-exec"
import { ListMcpResourcesTool, ReadMcpResourceTool } from "./mcp-resources"
import { McpAuthTool } from "./mcp-auth"
import { RequestPermissionsTool } from "./request-permissions"
import { AgentListTool, TaskOutputTool, TaskStopTool } from "./task-control"
import { EnterWorktreeTool, ExitWorktreeTool } from "./worktree"
import { TaskCreateTool, TaskGetTool, TaskListTool, TaskUpdateTool } from "./task-board"
import { MemoryTool } from "./memory"
import { SendMessageTool } from "./send-message"
import { NewContextWindowTool } from "./compact"
import { ScheduleTool } from "./schedule"
import {
  PreviewStartTool,
  PreviewStopTool,
  PreviewListTool,
  PreviewResizeTool,
  PreviewScreenshotTool,
  PreviewSnapshotTool,
  PreviewInspectTool,
  PreviewClickTool,
  PreviewFillTool,
  PreviewEvalTool,
  PreviewConsoleLogsTool,
  PreviewLogsTool,
  PreviewNetworkTool,
} from "./preview"
import { Storage } from "@/storage/storage"
import { SessionCompaction } from "@/session/compaction"
import { Worktree } from "@/worktree"
import { Git } from "@/git"
import { DeferredTools } from "./deferred"
import { makeToolSearch, type CatalogEntry } from "./tool-search"
import { ToolJsonSchema } from "./json-schema"
import * as Tool from "./tool"
import { Config } from "@/config/config"
import { type ToolContext as PluginToolContext, type ToolDefinition } from "@trapgaint-ai/plugin"
import type { JSONSchema7, JSONSchema7Definition } from "@ai-sdk/provider"
import { Schema } from "effect"
import z from "zod"
import { Plugin } from "../plugin"
import { Provider } from "@/provider/provider"

import { WebSearchTool } from "./websearch"
import { LspTool } from "./lsp"
import * as Truncate from "./truncate"
import { ApplyPatchTool } from "./apply_patch"
import { Glob } from "@trapgaint-ai/core/util/glob"
import path from "path"
import { pathToFileURL } from "url"
import { Effect, Layer, Context } from "effect"
import { ChildProcessSpawner } from "effect/unstable/process/ChildProcessSpawner"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { Format } from "../format"
import { InstanceState } from "@/effect/instance-state"
import { EffectBridge } from "@/effect/bridge"
import { errorMessage } from "@/util/error"
import { Question } from "../question"
import { Todo } from "../session/todo"
import { LSP } from "@/lsp/lsp"
import { Instruction } from "../session/instruction"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Agent } from "../agent/agent"
import { Skill } from "../skill"
import { Permission } from "@/permission"
import { BackgroundJob } from "@/background/job"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { MCP } from "@/mcp"
import { PermissionV1 } from "@trapgaint-ai/core/v1/permission"
import { McpCatalog } from "@/mcp/catalog"

/**
 * Web search ships for every provider and every model.
 *
 * Both backends answer unauthenticated requests, and `selectWebSearchProvider`
 * picks one by session hash when neither backend flag is set, so the tool works
 * with no credentials configured. The old `providerID === trapgaint` gate was
 * therefore a provider restriction rather than a credential requirement, and a
 * tool that appears or disappears with the model picker is exactly the kind of
 * divergence this agent is not supposed to have.
 *
 * `TRAPGAINT_DISABLE_WEBSEARCH=1` turns it off everywhere; denying the
 * `websearch` permission still works per-agent. `enableExa` / `enableParallel`
 * only choose which backend runs the query.
 */
export function webSearchEnabled(flags: { disableWebSearch?: boolean } = {}) {
  return flags.disableWebSearch !== true
}

type TaskDef = Tool.InferDef<typeof TaskTool>
type ReadDef = Tool.InferDef<typeof ReadTool>

type State = {
  custom: Tool.Def[]
  builtin: Tool.Def[]
  task: TaskDef
  read: ReadDef
}

export interface Interface {
  readonly ids: () => Effect.Effect<string[]>
  readonly all: () => Effect.Effect<Tool.Def[]>
  readonly named: () => Effect.Effect<{ task: TaskDef; read: ReadDef }>
  readonly tools: (model: {
    providerID: ProviderV2.ID
    modelID: ModelV2.ID
    agent: Agent.Info
    permission?: PermissionV1.Ruleset
    enabled?: Record<string, boolean>
    remote?: Record<string, MCP.McpTool>
    /** Needed to tell which deferred tools this session has already fetched. */
    sessionID?: string
  }) => Effect.Effect<Tool.Def[]>
}

export class Service extends Context.Service<Service, Interface>()("@trapgaint/ToolRegistry") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const config = yield* Config.Service
    const plugin = yield* Plugin.Service
    const agents = yield* Agent.Service
    const truncate = yield* Truncate.Service
    const flags = yield* RuntimeFlags.Service
    const mcp = yield* MCP.Service

    const invalid = yield* InvalidTool
    const task = yield* TaskTool
    const read = yield* ReadTool
    const question = yield* QuestionTool
    const pdf = yield* CreatePdfTool
    const alarm = yield* SetAlarmTool
    const todo = yield* TodoWriteTool
    const lsptool = yield* LspTool
    const plan = yield* PlanExitTool
    const webfetch = yield* WebFetchTool
    const download = yield* DownloadTool
    const websearch = yield* WebSearchTool
    const shell = yield* ShellTool
    const globtool = yield* GlobTool
    const writetool = yield* WriteTool
    const edit = yield* EditTool
    const greptool = yield* GrepTool
    const workspaceSearch = yield* WorkspaceSearchTool
    const patchtool = yield* ApplyPatchTool
    const skilltool = yield* SkillTool
    const contexttool = yield* ContextTool
    const historySearch = yield* HistorySearchTool
    const currenttime = yield* CurrentTimeTool
    const sleeptool = yield* SleepTool
    const notebooktool = yield* NotebookEditTool
    const unifiedexec = yield* UnifiedExecTool
    const planenter = yield* PlanEnterTool
    const mcplist = yield* ListMcpResourcesTool
    const mcpread = yield* ReadMcpResourceTool
    const mcpauth = yield* McpAuthTool
    const requestpermissions = yield* RequestPermissionsTool
    const agentlist = yield* AgentListTool
    const taskoutput = yield* TaskOutputTool
    const taskstop = yield* TaskStopTool
    const enterworktree = yield* EnterWorktreeTool
    const exitworktree = yield* ExitWorktreeTool
    const taskcreate = yield* TaskCreateTool
    const taskget = yield* TaskGetTool
    const tasklist = yield* TaskListTool
    const taskupdate = yield* TaskUpdateTool
    const memorytool = yield* MemoryTool
    const sendmessage = yield* SendMessageTool
    const newcontext = yield* NewContextWindowTool
    const scheduletool = yield* ScheduleTool
    const previewstart = yield* PreviewStartTool
    const previewstop = yield* PreviewStopTool
    const previewlist = yield* PreviewListTool
    const previewresize = yield* PreviewResizeTool
    const previewscreenshot = yield* PreviewScreenshotTool
    const previewsnapshot = yield* PreviewSnapshotTool
    const previewinspect = yield* PreviewInspectTool
    const previewclick = yield* PreviewClickTool
    const previewfill = yield* PreviewFillTool
    const previeweval = yield* PreviewEvalTool
    const previewconsole = yield* PreviewConsoleLogsTool
    const previewlogs = yield* PreviewLogsTool
    const previewnetwork = yield* PreviewNetworkTool
    // `catalog` is declared further down; the thunk defers the lookup until a
    // search actually runs, which is what lets the catalog include this tool's
    // own registry without the two constructing each other.
    const searchtool = yield* makeToolSearch({ catalog: (ctx) => catalog(ctx) })
    const agent = yield* Agent.Service
    const codeMode = flags.experimentalCodeMode ? yield* Effect.promise(() => import("./code-mode")) : undefined
    const codeModeTool = codeMode ? yield* codeMode.CodeModeTool : undefined
    const workflow = flags.experimentalWorkflow ? yield* Effect.promise(() => import("./workflow")) : undefined
    const workflowTool = workflow ? yield* workflow.WorkflowTool : undefined

    const state: InstanceState.InstanceState<State> = yield* InstanceState.make<State>(
      Effect.fn("ToolRegistry.state")(function* (ctx) {
        const custom: Tool.Def[] = []

        function fromPlugin(id: string, def: ToolDefinition): Tool.Def {
          // Plugin tools still expose Zod args publicly; keep that compatibility
          // boxed at the registry boundary and give the LLM the original JSON Schema.
          // Normalize missing args to `{}` once — pre-1.14.49 the code was
          // `z.object(def.args)` and Zod silently tolerated undefined (#27451, #27630).
          const args = def.args ?? {}
          const entries = Object.entries(args)
          const allZod = entries.every((entry) => isZodType(entry[1]))
          const zodParams = allZod ? z.object(args) : undefined
          const jsonSchema = zodParams ? zodJsonSchema(zodParams) : legacyJsonSchema(entries)
          const parameters = zodParams
            ? Schema.declare<unknown>((u): u is unknown => zodParams.safeParse(u).success)
            : Schema.Unknown
          return {
            id,
            parameters,
            jsonSchema,
            description: def.description,
            execute: (args, toolCtx) =>
              Effect.gen(function* () {
                // Bridge the host's Effect-based `ask` into a Promise-returning
                // function for the plugin to make sure context persists
                const bridge = yield* EffectBridge.make()
                const pluginCtx: PluginToolContext = {
                  ...toolCtx,
                  ask: (req) => bridge.promise(toolCtx.ask(req)),
                  directory: ctx.directory,
                  worktree: ctx.worktree,
                }
                const result = yield* Effect.promise(() => def.execute(args as any, pluginCtx))
                const output = typeof result === "string" ? result : result.output
                const metadata = typeof result === "string" ? {} : (result.metadata ?? {})
                const attachments = typeof result === "string" ? undefined : result.attachments
                const info = yield* agent.get(toolCtx.agent)
                const out = yield* truncate.output(output, {}, info)
                return {
                  title: typeof result === "string" ? "" : (result.title ?? ""),
                  output: out.truncated ? out.content : output,
                  attachments,
                  metadata: {
                    ...metadata,
                    truncated: out.truncated,
                    ...(out.truncated && { outputPath: out.outputPath }),
                  },
                }
              }).pipe(
                Effect.withSpan("Tool.execute", {
                  attributes: {
                    "tool.name": id,
                    "session.id": toolCtx.sessionID,
                    "message.id": toolCtx.messageID,
                    ...(toolCtx.callID ? { "tool.call_id": toolCtx.callID } : {}),
                  },
                }),
              ),
          }
        }

        const dirs = yield* config.directories()
        const matches = dirs.flatMap((dir) =>
          Glob.scanSync("{tool,tools}/*.{js,ts}", { cwd: dir, absolute: true, dot: true, symlink: true }),
        )
        if (matches.length) yield* config.waitForDependencies()
        for (const match of matches) {
          const namespace = path.basename(match, path.extname(match))
          // `match` is an absolute filesystem path from `Glob.scanSync(..., { absolute: true })`.
          // Import it as `file://` so Node on Windows accepts the dynamic import.
          //
          // A user tool file is arbitrary code we do not control: it can fail to resolve, fail to
          // parse, or throw at module scope. `Effect.promise` would turn any of those into a defect
          // that kills the fiber building the registry — and since the registry is built on the
          // first prompt, that presented as a session that answered nothing at all. Skip the file
          // and log it instead; the rest of the tools stay available.
          const mod = yield* Effect.tryPromise({
            try: () => import(pathToFileURL(match).href),
            catch: errorMessage,
          }).pipe(
            Effect.tapError((error) => Effect.logError("failed to load custom tool file", { path: match, error })),
            Effect.option,
          )
          if (mod._tag === "None") continue
          for (const [id, def] of Object.entries(mod.value)) {
            if (!isPluginTool(def)) continue
            custom.push(fromPlugin(id === "default" ? namespace : `${namespace}_${id}`, def))
          }
        }

        const plugins = yield* plugin.list()
        for (const p of plugins) {
          for (const [id, def] of Object.entries(p.tool ?? {})) {
            custom.push(fromPlugin(id, def))
          }
        }

        yield* config.get()
        const questionEnabled = ["app", "cli", "desktop", "mobile"].includes(flags.client) || flags.enableQuestionTool

        const tool = yield* Effect.all({
          invalid: Tool.init(invalid),
          shell: Tool.init(shell),
          read: Tool.init(read),
          glob: Tool.init(globtool),
          grep: Tool.init(greptool),
          workspace_search: Tool.init(workspaceSearch),
          edit: Tool.init(edit),
          write: Tool.init(writetool),
          task: Tool.init(task),
          fetch: Tool.init(webfetch),
          download: Tool.init(download),
          todo: Tool.init(todo),
          search: Tool.init(websearch),
          skill: Tool.init(skilltool),
          patch: Tool.init(patchtool),
          question: Tool.init(question),
          pdf: Tool.init(pdf),
          alarm: Tool.init(alarm),
          lsp: Tool.init(lsptool),
          plan: Tool.init(plan),
          context: Tool.init(contexttool),
          history_search: Tool.init(historySearch),
          current_time: Tool.init(currenttime),
          sleep: Tool.init(sleeptool),
          notebook: Tool.init(notebooktool),
          unified_exec: Tool.init(unifiedexec),
          plan_enter: Tool.init(planenter),
          mcp_list: Tool.init(mcplist),
          mcp_read: Tool.init(mcpread),
          mcp_auth: Tool.init(mcpauth),
          request_permissions: Tool.init(requestpermissions),
          agent_list: Tool.init(agentlist),
          task_output: Tool.init(taskoutput),
          task_stop: Tool.init(taskstop),
          enter_worktree: Tool.init(enterworktree),
          exit_worktree: Tool.init(exitworktree),
          task_create: Tool.init(taskcreate),
          task_get: Tool.init(taskget),
          task_list: Tool.init(tasklist),
          task_update: Tool.init(taskupdate),
          memory: Tool.init(memorytool),
          send_message: Tool.init(sendmessage),
          new_context_window: Tool.init(newcontext),
          schedule: Tool.init(scheduletool),
          preview_start: Tool.init(previewstart),
          preview_stop: Tool.init(previewstop),
          preview_list: Tool.init(previewlist),
          preview_resize: Tool.init(previewresize),
          preview_screenshot: Tool.init(previewscreenshot),
          preview_snapshot: Tool.init(previewsnapshot),
          preview_inspect: Tool.init(previewinspect),
          preview_click: Tool.init(previewclick),
          preview_fill: Tool.init(previewfill),
          preview_eval: Tool.init(previeweval),
          preview_console_logs: Tool.init(previewconsole),
          preview_logs: Tool.init(previewlogs),
          preview_network: Tool.init(previewnetwork),
          toolsearch: Tool.init(searchtool),
          ...(codeModeTool ? { execute: Tool.init(codeModeTool) } : {}),
          ...(workflowTool ? { workflow: Tool.init(workflowTool) } : {}),
        })

        return {
          custom,
          builtin: [
            tool.invalid,
            ...(questionEnabled ? [tool.question] : []),
            ...(flags.client === "mobile" || flags.client === "desktop" ? [tool.pdf] : []),
            ...(flags.client === "mobile" ? [tool.alarm] : []),
            tool.shell,
            tool.read,
            tool.glob,
            tool.grep,
            tool.workspace_search,
            tool.edit,
            tool.write,
            tool.task,
            tool.fetch,
            tool.download,
            tool.todo,
            tool.search,
            tool.skill,
            tool.patch,
            tool.context,
            ...(["mobile", "desktop"].includes(flags.client) ? [tool.history_search] : []),
            tool.current_time,
            tool.sleep,
            tool.toolsearch,
            tool.mcp_list,
            tool.mcp_read,
            tool.agent_list,
            tool.task_output,
            ...(tool.execute ? [tool.execute] : []),
            ...(tool.workflow ? [tool.workflow] : []),
            ...(flags.experimentalNotebookTool ? [tool.notebook] : []),
            ...(flags.experimentalUnifiedExec ? [tool.unified_exec] : []),
            ...(flags.experimentalLspTool ? [tool.lsp] : []),
            ...(flags.experimentalPlanMode && flags.client === "cli" ? [tool.plan, tool.plan_enter] : []),
            ...(!flags.experimentalPlanMode && ["desktop", "mobile"].includes(flags.client) ? [tool.plan] : []),
            ...(flags.experimentalMcpAuth ? [tool.mcp_auth] : []),
            ...(flags.experimentalRequestPermissions ? [tool.request_permissions] : []),
            ...(flags.experimentalBackgroundSubagents ? [tool.task_stop] : []),
            ...(flags.experimentalWorktreeTools ? [tool.enter_worktree, tool.exit_worktree] : []),
            ...(flags.experimentalTaskBoard ? [tool.task_create, tool.task_get, tool.task_list, tool.task_update] : []),
            ...(flags.experimentalMemoryTool ? [tool.memory] : []),
            ...(flags.experimentalSendMessage ? [tool.send_message] : []),
            ...(flags.experimentalCompactTool ? [tool.new_context_window] : []),
            ...(flags.experimentalScheduleTool ? [tool.schedule] : []),
            // All thirteen or none: the read-only six have nothing to read until
            // `preview_start` has opened a page. See `experimentalPreviewTools`.
            ...(flags.experimentalPreviewTools
              ? [
                  tool.preview_start,
                  tool.preview_stop,
                  tool.preview_list,
                  tool.preview_resize,
                  tool.preview_screenshot,
                  tool.preview_snapshot,
                  tool.preview_inspect,
                  tool.preview_click,
                  tool.preview_fill,
                  tool.preview_eval,
                  tool.preview_console_logs,
                  tool.preview_logs,
                  tool.preview_network,
                ]
              : []),
          ],
          task: tool.task,
          read: tool.read,
        }
      }),
    )

    const all: Interface["all"] = Effect.fn("ToolRegistry.all")(function* () {
      const s = yield* InstanceState.get(state)
      return [...s.builtin, ...s.custom] as Tool.Def[]
    })

    const ids: Interface["ids"] = Effect.fn("ToolRegistry.ids")(function* () {
      return (yield* all()).map((tool) => tool.id)
    })

    // Use the exact definitions from this turn, including plugin overrides. Re-entering
    // registry.tools here would run definition hooks and query MCP again on every lookup.
    const catalog = Effect.fn("ToolRegistry.catalog")(function* (ctx: Tool.Context) {
      const s = yield* InstanceState.get(state)
      const ruleset = ctx.catalog?.ruleset ?? (yield* agents.get(ctx.agent)).permission
      const enabled = ctx.catalog?.enabled
      // The last definition with a given ID wins when SessionTools builds the request.
      const local = new Map((ctx.catalog?.local ?? [...s.builtin, ...s.custom]).map((item) => [item.id, item]))
      const disabled = Permission.disabled([...local.keys()], ruleset)
      const entries: CatalogEntry[] = []
      const customIDs = new Set(s.custom.map((item) => item.id))
      for (const item of local.values()) {
        if (!searchable(item.id, enabled) || disabled.has(item.id)) continue
        if (item.id === DownloadTool.id && !canDownload(ctx.agent, ruleset, enabled)) continue
        if (item.id === "workspace_search" && !canSearchWorkspace(ruleset, enabled)) continue
        if (item.id === "execute" && !ctx.catalog) continue
        entries.push({
          name: item.id,
          description: item.description,
          parameters: ToolJsonSchema.fromTool(item),
          source: customIDs.has(item.id) ? "custom" : "builtin",
          deferred: false,
        })
      }

      // Code mode exposes only the execute wrapper. Activating a raw MCP name
      // would never make it callable on the next step.
      if (flags.experimentalCodeMode) return entries
      const remote = Permission.visibleTools(ctx.catalog?.remote ?? (yield* mcp.tools()), ruleset)
      const defer = DeferredTools.shouldDefer(flags, remote, ruleset, enabled)
      for (const [name, entry] of Object.entries(remote)) {
        if (!searchable(name, enabled)) continue
        entries.push({
          name,
          description: entry.def.description ?? "",
          parameters: (entry.def.inputSchema as JSONSchema7 | undefined) ?? { type: "object", properties: {} },
          source: "mcp",
          deferred: defer && !DeferredTools.isActivated(ctx.sessionID, name),
        })
      }

      return entries
    })

    function canDownload(agent: string, ruleset: PermissionV1.Ruleset, enabled?: Record<string, boolean>) {
      const required = ["download", "webfetch", "edit", "write"]
      return (
        agent !== "plan" &&
        required.every((id) => enabled?.[id] !== false) &&
        !Permission.disabled(required, ruleset).size
      )
    }

    function canSearchWorkspace(ruleset: PermissionV1.Ruleset, enabled?: Record<string, boolean>) {
      const required = ["glob", "grep", "workspace_search"]
      return required.every((id) => enabled?.[id] !== false) && !Permission.disabled(required, ruleset).size
    }

    function searchable(name: string, enabled?: Record<string, boolean>) {
      if (name === "tool_search" || name === InvalidTool.id || enabled?.[name] === false) return false
      return name !== WebSearchTool.id || webSearchEnabled(flags)
    }

    /**
     * Names the tools whose schemas are being held back, so the model knows they
     * exist without paying for their parameters. Recomputed per request because
     * a session activates more of them as it goes.
     */
    const describeDeferred = Effect.fn("ToolRegistry.describeDeferred")(function* (
      input: Parameters<Interface["tools"]>[0],
    ) {
      if (flags.experimentalCodeMode) return
      if (!flags.experimentalDeferredTools && !["mobile", "desktop"].includes(flags.client)) return
      const ruleset = Permission.merge(input.agent.permission, input.permission ?? [])
      const remote = Permission.visibleTools(input.remote ?? (yield* mcp.tools()), ruleset)
      if (!DeferredTools.shouldDefer(flags, remote, ruleset, input.enabled)) return
      const pending = Object.entries(remote)
        .filter(([name]) => searchable(name, input.enabled))
        .filter(([name]) => !(input.sessionID && DeferredTools.isActivated(input.sessionID, name)))
        .map(([name, entry]) => ({
          name,
          description: (entry.def.description ?? "").split("\n", 1)[0]?.trim().slice(0, 100) ?? "",
        }))
        .toSorted((a, b) => a.name.localeCompare(b.name))
      if (pending.length === 0) return

      return [
        `${pending.length} tool${pending.length === 1 ? "" : "s"} ${pending.length === 1 ? "is" : "are"} available by name only. Search for one to get its parameters:`,
        ...pending.slice(0, 40).map((item) => `- ${item.name}${item.description ? `: ${item.description}` : ""}`),
        ...(pending.length > 40 ? [`${pending.length - 40} more tools are searchable by keyword or exact name.`] : []),
      ].join("\n")
    })

    const describeTask = Effect.fn("ToolRegistry.describeTask")(function* (agent: Agent.Info) {
      const items = (yield* agents.list()).filter((item) => item.mode !== "primary")
      const filtered = items.filter(
        (item) => Permission.evaluate("task", item.name, agent.permission).action !== "deny",
      )
      const list = filtered.toSorted((a, b) => a.name.localeCompare(b.name))
      const description = list
        .map(
          (item) =>
            `- ${item.name}: ${item.description ?? "This subagent should only be called manually by the user."}`,
        )
        .join("\n")
      // "fork" is not a configured agent, but from the model's side it is one more
      // type it can pass, so it belongs in the same list rather than in prose above it.
      const fork =
        flags.experimentalForkSubagents &&
        !filtered.some((item) => item.name === "fork") &&
        Permission.evaluate("task", "fork", agent.permission).action !== "deny"
          ? "- fork: A copy of you that already has this conversation in its context, with your agent, model, and tools. Use it when the work needs what you already know."
          : undefined
      return ["Available agent types and the tools they have access to:", description, fork].filter(Boolean).join("\n")
    })

    const describeCodeMode = Effect.fn("ToolRegistry.describeCodeMode")(function* (
      input: Parameters<Interface["tools"]>[0],
    ) {
      if (!codeMode) return
      const ruleset = Permission.merge(input.agent.permission, input.permission ?? [])
      const tools = Permission.visibleTools(input.remote ?? (yield* mcp.tools()), ruleset)
      for (const name of Object.keys(tools)) {
        if (input.enabled?.[name] === false) delete tools[name]
      }
      if (Object.keys(tools).length === 0) return
      return codeMode.describeCatalog(tools, Object.keys(yield* mcp.clients()).map(McpCatalog.sanitize))
    })

    const tools: Interface["tools"] = Effect.fn("ToolRegistry.tools")(function* (input) {
      /*
       * Deliberately not keyed on `input.providerID` or `input.modelID`: every model
       * gets the same tools. GPT models used to trade `edit` + `write` for
       * `apply_patch`, which made the same request behave differently on Claude, on
       * GPT, on Grok, and unpredictably on a custom model whose id happened to
       * contain "gpt-". All three editing tools now ship to everyone and the system
       * prompt says which one fits which job.
       */
      const filtered = (yield* all()).filter((tool) => {
        if (tool.id === DownloadTool.id)
          return canDownload(
            input.agent.name,
            Permission.merge(input.agent.permission, input.permission ?? []),
            input.enabled,
          )
        if (tool.id === PlanExitTool.id && ["desktop", "mobile"].includes(flags.client))
          return canExitPlan(input.agent, input.permission, input.enabled)
        if (tool.id === "workspace_search")
          return canSearchWorkspace(Permission.merge(input.agent.permission, input.permission ?? []), input.enabled)
        if (tool.id === WebSearchTool.id) return webSearchEnabled(flags)
        return true
      })

      const codeModeDescription = filtered.some((tool) => tool.id === "execute")
        ? yield* describeCodeMode(input)
        : undefined
      const deferredDescription = filtered.some((tool) => tool.id === "tool_search")
        ? yield* describeDeferred(input)
        : undefined
      const visible = filtered.filter((tool) => tool.id !== "execute" || codeModeDescription)

      return yield* Effect.forEach(
        visible,
        Effect.fnUntraced(function* (tool: Tool.Def) {
          const output = {
            description: tool.description,
            parameters: tool.parameters,
            jsonSchema: tool.jsonSchema,
          }
          yield* plugin.trigger("tool.definition", { toolID: tool.id }, output)
          const jsonSchema =
            output.parameters === tool.parameters || output.jsonSchema !== tool.jsonSchema
              ? output.jsonSchema
              : undefined
          return {
            id: tool.id,
            description: [
              output.description,
              tool.id === TaskTool.id ? yield* describeTask(input.agent) : undefined,
              tool.id === "execute" ? codeModeDescription : undefined,
              tool.id === "tool_search" ? deferredDescription : undefined,
            ]
              .filter(Boolean)
              .join("\n"),
            parameters: output.parameters,
            jsonSchema,
            execute: tool.execute,
            formatValidationError: tool.formatValidationError,
          }
        }),
        { concurrency: "unbounded" },
      )
    })

    const named: Interface["named"] = Effect.fn("ToolRegistry.named")(function* () {
      const s = yield* InstanceState.get(state)
      return { task: s.task, read: s.read }
    })

    return Service.of({ ids, all, named, tools })
  }),
)

function isZodType(value: unknown): value is z.ZodType {
  return typeof value === "object" && value !== null && "_zod" in value
}

function isPluginTool(value: unknown): value is ToolDefinition {
  return typeof value === "object" && value !== null && "args" in value && "description" in value && "execute" in value
}

function isJsonSchemaDefinition(value: unknown): value is JSONSchema7Definition {
  return typeof value === "boolean" || (typeof value === "object" && value !== null && !Array.isArray(value))
}

function legacyJsonSchema(entries: [string, unknown][]): JSONSchema7 {
  const properties = Object.fromEntries(
    entries.filter((entry): entry is [string, JSONSchema7Definition] => isJsonSchemaDefinition(entry[1])),
  )
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
  }
}

function zodJsonSchema(schema: z.ZodType): JSONSchema7 {
  const result = normalizeZodJsonSchema(z.toJSONSchema(schema, { io: "input", metadata: zodMetadataRegistry(schema) }))
  if (!isJsonSchemaObject(result)) throw new Error("plugin tool Zod schema produced a non-object JSON Schema")
  const { $defs, ...rest } = result
  return (
    $defs && isJsonSchemaObject($defs) ? { ...rest, definitions: $defs as JSONSchema7["definitions"] } : rest
  ) as JSONSchema7
}

function zodMetadataRegistry(schema: z.ZodType) {
  const registry = z.registry<Record<string, unknown>>()
  const seen = new WeakSet<object>()
  const collect = (value: unknown) => {
    if (typeof value !== "object" || value === null) return
    if (seen.has(value)) return
    seen.add(value)

    if (isZodType(value)) {
      const metadata = typeof value.meta === "function" ? value.meta() : undefined
      const description = typeof value.description === "string" ? value.description : undefined
      const merged = {
        ...(metadata && typeof metadata === "object" ? metadata : {}),
        ...(description ? { description } : {}),
      }
      if (Object.keys(merged).length) registry.add(value, merged)
      collect(value._zod.def)
      return
    }

    for (const item of Object.values(value)) collect(item)
  }
  collect(schema)
  return registry
}

function normalizeZodJsonSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => normalizeZodJsonSchema(item))
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter((entry) =>
        (entry[0] === "exclusiveMaximum" || entry[0] === "exclusiveMinimum") && typeof entry[1] === "boolean"
          ? false
          : true,
      )
      .map(([key, item]) => [key, normalizeZodJsonSchema(item)]),
  )
}

function isJsonSchemaObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Config.node,
    Plugin.node,
    Question.node,
    Todo.node,
    Agent.node,
    Skill.node,
    Session.node,
    BackgroundJob.node,
    Provider.node,
    LSP.node,
    Instruction.node,
    FSUtil.node,
    EventV2Bridge.node,
    httpClient,
    CrossSpawnSpawner.node,
    Format.node,
    Truncate.node,
    RuntimeFlags.node,
    MCP.node,
    Database.node,
    Ripgrep.node,
    Storage.node,
    SessionCompaction.node,
    Worktree.node,
    Git.node,
  ],
})

export * as ToolRegistry from "./registry"
