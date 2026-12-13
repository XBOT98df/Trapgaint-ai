import { Config, ConfigProvider, Context, Effect, Layer, Option } from "effect"
import { ConfigService } from "@/effect/config-service"

const bool = (name: string) => Config.boolean(name).pipe(Config.withDefault(false))
/** A path-shaped setting: absent, blank, or whitespace all read as "not set". */
const optionalPath = (name: string) =>
  Config.string(name).pipe(
    Config.map((value) => (value.trim() ? value.trim() : undefined)),
    Config.orElse(() => Config.succeed(undefined)),
  )
const positiveInteger = (name: string) =>
  Config.number(name).pipe(
    Config.map((value) => (Number.isInteger(value) && value > 0 ? value : undefined)),
    Config.orElse(() => Config.succeed(undefined)),
  )
const experimental = bool("TRAPGAINT_EXPERIMENTAL")
const enabledByExperimental = (name: string) =>
  Config.all({ experimental, enabled: Config.boolean(name).pipe(Config.option) }).pipe(
    Config.map((flags) => Option.getOrElse(flags.enabled, () => flags.experimental)),
  )

/**
 * `TRAPGAINT_POWER=1` turns on the curated set of capability-adding tools in one
 * switch, for people who want the full toolbox without learning fifteen flag
 * names.
 *
 * It is not an alias for `TRAPGAINT_EXPERIMENTAL`: the umbrella flag also enables
 * work in progress that can change behaviour for the worse (`code_mode`, deferred
 * MCP schemas, alternate formatters), so the power profile lists only the flags
 * that hand the agent something it could not do before. A specific flag still
 * wins over both, so `TRAPGAINT_POWER=1 TRAPGAINT_EXPERIMENTAL_MEMORY_TOOL=false`
 * does what it looks like.
 */
const power = bool("TRAPGAINT_POWER")
const enabledByPower = (name: string) =>
  Config.all({ power, experimental, enabled: Config.boolean(name).pipe(Config.option) }).pipe(
    Config.map((flags) => Option.getOrElse(flags.enabled, () => flags.power || flags.experimental)),
  )

/**
 * On unless the operator says otherwise. Used for capabilities that the rollout
 * policy would have shipped by default anyway — read-only tools, and additions to
 * a tool that already ships — where the flag only ever existed because the
 * feature was new.
 */
const enabledUnlessDisabled = (name: string) => Config.boolean(name).pipe(Config.withDefault(true))

export class Service extends ConfigService.Service<Service>()("@trapgaint/RuntimeFlags", {
  autoShare: bool("TRAPGAINT_AUTO_SHARE"),
  pure: bool("TRAPGAINT_PURE"),
  disableDefaultPlugins: bool("TRAPGAINT_DISABLE_DEFAULT_PLUGINS"),
  disableEmbeddedWebUi: bool("TRAPGAINT_DISABLE_EMBEDDED_WEB_UI"),
  /** Directory to serve the web UI from, outranking the copy embedded in the binary. Points at a
   *  built `packages/app` (the directory holding `index.html`); ignored when it holds no
   *  `index.html`, and irrelevant when `disableEmbeddedWebUi` is set. See
   *  `server/shared/ui.ts#resolveWebUISource`. */
  webUiDir: optionalPath("TRAPGAINT_WEB_UI_DIR"),
  disableExternalSkills: bool("TRAPGAINT_DISABLE_EXTERNAL_SKILLS"),
  disableLspDownload: bool("TRAPGAINT_DISABLE_LSP_DOWNLOAD"),
  // Web search is on for every provider and model; this is the one way to turn it
  // off globally. See `webSearchEnabled` in tool/registry.ts.
  disableWebSearch: bool("TRAPGAINT_DISABLE_WEBSEARCH"),
  disableClaudeCodePrompt: Config.all({
    broad: bool("TRAPGAINT_DISABLE_CLAUDE_CODE"),
    direct: bool("TRAPGAINT_DISABLE_CLAUDE_CODE_PROMPT"),
  }).pipe(Config.map((flags) => flags.broad || flags.direct)),
  disableClaudeCodeSkills: Config.all({
    broad: bool("TRAPGAINT_DISABLE_CLAUDE_CODE"),
    direct: bool("TRAPGAINT_DISABLE_CLAUDE_CODE_SKILLS"),
  }).pipe(Config.map((flags) => flags.broad || flags.direct)),
  enableExa: Config.all({
    experimental,
    enabled: bool("TRAPGAINT_ENABLE_EXA"),
    legacy: bool("TRAPGAINT_EXPERIMENTAL_EXA"),
  }).pipe(Config.map((flags) => flags.experimental || flags.enabled || flags.legacy)),
  enableParallel: Config.all({
    enabled: bool("TRAPGAINT_ENABLE_PARALLEL"),
    legacy: bool("TRAPGAINT_EXPERIMENTAL_PARALLEL"),
  }).pipe(Config.map((flags) => flags.enabled || flags.legacy)),
  enableExperimentalModels: bool("TRAPGAINT_ENABLE_EXPERIMENTAL_MODELS"),
  enableQuestionTool: bool("TRAPGAINT_ENABLE_QUESTION_TOOL"),
  experimentalReferences: enabledByExperimental("TRAPGAINT_EXPERIMENTAL_REFERENCES"),
  experimentalBackgroundSubagents: enabledByPower("TRAPGAINT_EXPERIMENTAL_BACKGROUND_SUBAGENTS"),
  experimentalLspTy: bool("TRAPGAINT_EXPERIMENTAL_LSP_TY"),
  // Read-only code intelligence: hover, diagnostics, references. The rollout policy
  // ships read-only tools on by default, so this one no longer waits for a flag.
  experimentalLspTool: enabledUnlessDisabled("TRAPGAINT_EXPERIMENTAL_LSP_TOOL"),
  experimentalOxfmt: enabledByExperimental("TRAPGAINT_EXPERIMENTAL_OXFMT"),
  experimentalPlanMode: enabledByPower("TRAPGAINT_EXPERIMENTAL_PLAN_MODE"),
  experimentalCodeMode: enabledByExperimental("TRAPGAINT_EXPERIMENTAL_CODE_MODE"),
  experimentalNotebookTool: enabledByPower("TRAPGAINT_EXPERIMENTAL_NOTEBOOK_TOOL"),
  experimentalUnifiedExec: enabledByPower("TRAPGAINT_EXPERIMENTAL_UNIFIED_EXEC"),
  // One more value for `task`'s existing `subagent_type`, not a new surface.
  experimentalForkSubagents: enabledUnlessDisabled("TRAPGAINT_EXPERIMENTAL_FORK_SUBAGENTS"),
  // Two more optional arguments to `task`, letting a fan-out pick a model per subagent
  // instead of running every one on the caller's model. Off is for operators who want
  // every request in a session billed to one model no matter who asks.
  experimentalSubagentModel: enabledUnlessDisabled("TRAPGAINT_EXPERIMENTAL_SUBAGENT_MODEL"),
  // One more optional argument to `task`: a JSON Schema the subagent has to answer
  // through. Additive and read-only from the caller's side -- the engine it drives
  // already ships for top-level prompts -- so it follows the same rollout as above.
  experimentalSubagentSchema: enabledUnlessDisabled("TRAPGAINT_EXPERIMENTAL_SUBAGENT_SCHEMA"),
  // Tools that change state outside the transcript, so each one opts in on its own
  // — individually, or all at once through the power profile.
  experimentalMcpAuth: enabledByPower("TRAPGAINT_EXPERIMENTAL_MCP_AUTH"),
  // Asking for permissions widens what later calls may do without asking again, so it
  // stays behind the profile even though the user still answers every prompt.
  experimentalRequestPermissions: enabledByPower("TRAPGAINT_EXPERIMENTAL_REQUEST_PERMISSIONS"),
  experimentalWorktreeTools: enabledByPower("TRAPGAINT_EXPERIMENTAL_WORKTREE_TOOLS"),
  experimentalTaskBoard: enabledByPower("TRAPGAINT_EXPERIMENTAL_TASK_BOARD"),
  experimentalMemoryTool: enabledByPower("TRAPGAINT_EXPERIMENTAL_MEMORY_TOOL"),
  experimentalSendMessage: enabledByPower("TRAPGAINT_EXPERIMENTAL_SEND_MESSAGE"),
  experimentalCompactTool: enabledByPower("TRAPGAINT_EXPERIMENTAL_COMPACT_TOOL"),
  experimentalScheduleTool: enabledByPower("TRAPGAINT_EXPERIMENTAL_SCHEDULE_TOOL"),
  // Runs a script that spawns subagents, so it can do anything a fan-out of `task`
  // calls can do -- dozens of them, on a plan the model wrote rather than one the
  // user read. State-changing by construction, so it opts in.
  experimentalWorkflow: enabledByPower("TRAPGAINT_EXPERIMENTAL_WORKFLOW"),
  // The whole preview suite behind one flag, read-only members included. Six of the
  // thirteen only report what a page already open is showing, which the rollout
  // policy would ship on — but every one of them is inert until `preview_start` has
  // run a dev server, so shipping them separately would advertise six tools that can
  // only answer "no preview is running". `preview_start` itself spawns a process
  // from the repo and `preview_eval` runs script in a browser the user is logged
  // into, so the suite as a whole is state-changing and opts in.
  experimentalPreviewTools: enabledByPower("TRAPGAINT_EXPERIMENTAL_PREVIEW_TOOLS"),
  // Withholds MCP tool schemas from the request until `tool_search` fetches them.
  // Deliberately outside the power profile: it removes information from the request
  // to save tokens, which is the opposite of what the profile is for.
  experimentalDeferredTools: enabledByExperimental("TRAPGAINT_EXPERIMENTAL_DEFERRED_TOOLS"),
  // An explicit false keeps all schemas eager, including in the app clients.
  autoDeferTools: Config.boolean("TRAPGAINT_EXPERIMENTAL_DEFERRED_TOOLS").pipe(
    Config.option,
    Config.map(Option.isNone),
  ),
  experimentalEventSystem: enabledByExperimental("TRAPGAINT_EXPERIMENTAL_EVENT_SYSTEM"),
  experimentalWorkspaces: enabledByExperimental("TRAPGAINT_EXPERIMENTAL_WORKSPACES"),
  experimentalIconDiscovery: enabledByExperimental("TRAPGAINT_EXPERIMENTAL_ICON_DISCOVERY"),
  outputTokenMax: positiveInteger("TRAPGAINT_EXPERIMENTAL_OUTPUT_TOKEN_MAX"),
  bashDefaultTimeoutMs: positiveInteger("TRAPGAINT_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS"),
  experimentalNativeLlm: bool("TRAPGAINT_EXPERIMENTAL_NATIVE_LLM"),
  experimentalWebSockets: bool("TRAPGAINT_EXPERIMENTAL_WEBSOCKETS"),
  client: Config.string("TRAPGAINT_CLIENT").pipe(Config.withDefault("cli")),
}) {}

export type Info = Context.Service.Shape<typeof Service>

const emptyConfigLayer = Service.layer.pipe(
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
  Layer.orDie,
)

export const layer = (overrides: Partial<Info> = {}) =>
  Layer.effect(
    Service,
    Effect.gen(function* () {
      const flags = yield* Service
      return Service.of({ ...flags, ...overrides })
    }),
  ).pipe(Layer.provide(emptyConfigLayer))

export const node = LayerNode.make({ service: Service, layer: Service.layer.pipe(Layer.orDie), deps: [] })

export * as RuntimeFlags from "./runtime-flags"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
