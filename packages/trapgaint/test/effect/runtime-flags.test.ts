import { describe, expect } from "bun:test"
import { ConfigProvider, Effect, Layer } from "effect"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import { it } from "../lib/effect"

const fromConfig = (input: Record<string, unknown>) =>
  AppNodeBuilder.build(RuntimeFlags.node).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(input))))

const readFlags = RuntimeFlags.Service.useSync((flags) => flags)

describe("RuntimeFlags", () => {
  it.effect("an explicit opt-out keeps large app catalogs eager", () =>
    Effect.gen(function* () {
      const defaults = yield* readFlags.pipe(Effect.provide(fromConfig({})))
      expect(defaults.autoDeferTools).toBe(true)
      const disabled = yield* readFlags.pipe(
        Effect.provide(fromConfig({ TRAPGAINT_EXPERIMENTAL: "true", TRAPGAINT_EXPERIMENTAL_DEFERRED_TOOLS: "false" })),
      )
      expect(disabled.experimentalDeferredTools).toBe(false)
      expect(disabled.autoDeferTools).toBe(false)
    }),
  )

  it.effect("layer defaults autoShare to false", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({})))

      expect(flags.autoShare).toBe(false)
    }),
  )

  it.effect("layer parses plugin flags from the active ConfigProvider", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(
        Effect.provide(
          fromConfig({
            TRAPGAINT_PURE: "true",
            TRAPGAINT_DISABLE_DEFAULT_PLUGINS: "true",
            TRAPGAINT_AUTO_SHARE: "true",
            TRAPGAINT_DISABLE_EMBEDDED_WEB_UI: "true",
            TRAPGAINT_DISABLE_EXTERNAL_SKILLS: "true",
            TRAPGAINT_DISABLE_LSP_DOWNLOAD: "true",
            TRAPGAINT_EXPERIMENTAL: "true",
            TRAPGAINT_ENABLE_EXA: "true",
            TRAPGAINT_ENABLE_PARALLEL: "true",
            TRAPGAINT_ENABLE_EXPERIMENTAL_MODELS: "true",
            TRAPGAINT_ENABLE_QUESTION_TOOL: "true",
            TRAPGAINT_CLIENT: "desktop",
          }),
        ),
      )

      expect(flags.pure).toBe(true)
      expect(flags.autoShare).toBe(true)
      expect(flags.disableDefaultPlugins).toBe(true)
      expect(flags.disableEmbeddedWebUi).toBe(true)
      expect(flags.disableExternalSkills).toBe(true)
      expect(flags.disableLspDownload).toBe(true)
      expect(flags.disableClaudeCodePrompt).toBe(false)
      expect(flags.enableExa).toBe(true)
      expect(flags.enableParallel).toBe(true)
      expect(flags.enableExperimentalModels).toBe(true)
      expect(flags.enableQuestionTool).toBe(true)
      expect(flags.experimentalReferences).toBe(true)
      expect(flags.experimentalBackgroundSubagents).toBe(true)
      expect(flags.experimentalLspTy).toBe(false)
      expect(flags.experimentalLspTool).toBe(true)
      expect(flags.experimentalOxfmt).toBe(true)
      expect(flags.experimentalPlanMode).toBe(true)
      expect(flags.experimentalEventSystem).toBe(true)
      expect(flags.experimentalWorkspaces).toBe(true)
      expect(flags.experimentalIconDiscovery).toBe(true)
      expect(flags.experimentalNativeLlm).toBe(false)
      expect(flags.experimentalWebSockets).toBe(false)
      expect(flags.client).toBe("desktop")
    }),
  )

  it.effect("layer parses TRAPGAINT_EXPERIMENTAL_LSP_TY", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(
        Effect.provide(
          fromConfig({
            TRAPGAINT_EXPERIMENTAL_LSP_TY: "true",
          }),
        ),
      )

      expect(flags.experimentalLspTy).toBe(true)
    }),
  )

  it.effect("enables native LLM via dedicated flag only", () =>
    Effect.gen(function* () {
      const explicit = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_EXPERIMENTAL_NATIVE_LLM: "true" })))
      const umbrella = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_EXPERIMENTAL: "true" })))

      expect(explicit.experimentalNativeLlm).toBe(true)
      expect(umbrella.experimentalNativeLlm).toBe(false)
    }),
  )

  it.effect("enables WebSockets via dedicated flag only", () =>
    Effect.gen(function* () {
      const explicit = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_EXPERIMENTAL_WEBSOCKETS: "true" })))
      const umbrella = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_EXPERIMENTAL: "true" })))

      expect(explicit.experimentalWebSockets).toBe(true)
      expect(umbrella.experimentalWebSockets).toBe(false)
    }),
  )

  it.effect("layer accepts partial test overrides and fills defaults from Config definitions", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(
        Effect.provide(RuntimeFlags.layer({ disableDefaultPlugins: true, bashDefaultTimeoutMs: 1_000 })),
      )

      expect(flags.pure).toBe(false)
      expect(flags.autoShare).toBe(false)
      expect(flags.disableDefaultPlugins).toBe(true)
      expect(flags.disableEmbeddedWebUi).toBe(false)
      expect(flags.disableExternalSkills).toBe(false)
      expect(flags.disableLspDownload).toBe(false)
      expect(flags.disableClaudeCodePrompt).toBe(false)
      expect(flags.disableClaudeCodeSkills).toBe(false)
      expect(flags.enableExa).toBe(false)
      expect(flags.experimentalIconDiscovery).toBe(false)
      expect(flags.experimentalOxfmt).toBe(false)
      expect(flags.outputTokenMax).toBeUndefined()
      expect(flags.bashDefaultTimeoutMs).toBe(1_000)
      expect(flags.enableExperimentalModels).toBe(false)
      expect(flags.client).toBe("cli")
    }),
  )

  it.effect("experimentalIconDiscovery defaults to false", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({})))

      expect(flags.experimentalIconDiscovery).toBe(false)
    }),
  )

  it.effect("disableExternalSkills defaults to false", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({})))

      expect(flags.disableExternalSkills).toBe(false)
    }),
  )

  it.effect("disableExternalSkills reads TRAPGAINT_DISABLE_EXTERNAL_SKILLS", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_DISABLE_EXTERNAL_SKILLS: "true" })))

      expect(flags.disableExternalSkills).toBe(true)
    }),
  )

  it.effect("disableLspDownload defaults to false", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({})))

      expect(flags.disableLspDownload).toBe(false)
    }),
  )

  it.effect("disableLspDownload reads TRAPGAINT_DISABLE_LSP_DOWNLOAD", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_DISABLE_LSP_DOWNLOAD: "true" })))

      expect(flags.disableLspDownload).toBe(true)
    }),
  )

  it.effect("disableClaudeCodePrompt defaults to false", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({})))

      expect(flags.disableClaudeCodePrompt).toBe(false)
    }),
  )

  it.effect("disableClaudeCodePrompt reads TRAPGAINT_DISABLE_CLAUDE_CODE_PROMPT", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_DISABLE_CLAUDE_CODE_PROMPT: "true" })))

      expect(flags.disableClaudeCodePrompt).toBe(true)
    }),
  )

  it.effect("disableClaudeCodePrompt inherits TRAPGAINT_DISABLE_CLAUDE_CODE", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_DISABLE_CLAUDE_CODE: "true" })))

      expect(flags.disableClaudeCodePrompt).toBe(true)
    }),
  )

  it.effect("experimentalIconDiscovery reads TRAPGAINT_EXPERIMENTAL_ICON_DISCOVERY", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_EXPERIMENTAL_ICON_DISCOVERY: "true" })))

      expect(flags.experimentalIconDiscovery).toBe(true)
    }),
  )

  it.effect("experimentalIconDiscovery inherits TRAPGAINT_EXPERIMENTAL", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_EXPERIMENTAL: "true" })))

      expect(flags.experimentalIconDiscovery).toBe(true)
    }),
  )

  it.effect("specific experimental flags override TRAPGAINT_EXPERIMENTAL", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(
        Effect.provide(
          fromConfig({
            TRAPGAINT_EXPERIMENTAL: "true",
            TRAPGAINT_EXPERIMENTAL_ICON_DISCOVERY: "false",
          }),
        ),
      )

      expect(flags.experimentalIconDiscovery).toBe(false)
    }),
  )

  it.effect("experimentalOxfmt defaults to false", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({})))

      expect(flags.experimentalOxfmt).toBe(false)
    }),
  )

  it.effect("experimentalOxfmt is enabled by TRAPGAINT_EXPERIMENTAL_OXFMT", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(
        Effect.provide(
          fromConfig({
            TRAPGAINT_EXPERIMENTAL_OXFMT: "true",
          }),
        ),
      )

      expect(flags.experimentalOxfmt).toBe(true)
    }),
  )

  it.effect("experimentalOxfmt inherits TRAPGAINT_EXPERIMENTAL", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(
        Effect.provide(
          fromConfig({
            TRAPGAINT_EXPERIMENTAL: "true",
          }),
        ),
      )

      expect(flags.experimentalOxfmt).toBe(true)
    }),
  )

  for (const input of [
    { name: "absent", config: {}, expected: undefined },
    {
      name: "valid positive integer",
      config: { TRAPGAINT_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS: "1234" },
      expected: 1234,
    },
    {
      name: "invalid string",
      config: { TRAPGAINT_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS: "nope" },
      expected: undefined,
    },
    { name: "zero", config: { TRAPGAINT_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS: "0" }, expected: undefined },
    { name: "negative", config: { TRAPGAINT_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS: "-1" }, expected: undefined },
    {
      name: "non-integer",
      config: { TRAPGAINT_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS: "1.5" },
      expected: undefined,
    },
  ]) {
    it.effect(`parses bashDefaultTimeoutMs from config: ${input.name}`, () =>
      Effect.gen(function* () {
        const flags = yield* readFlags.pipe(Effect.provide(fromConfig(input.config)))

        expect(flags.bashDefaultTimeoutMs).toBe(input.expected)
      }),
    )
  }

  for (const input of [
    { name: "absent", config: {}, expected: undefined },
    {
      name: "valid positive integer",
      config: { TRAPGAINT_EXPERIMENTAL_OUTPUT_TOKEN_MAX: "1234" },
      expected: 1234,
    },
    {
      name: "invalid string",
      config: { TRAPGAINT_EXPERIMENTAL_OUTPUT_TOKEN_MAX: "nope" },
      expected: undefined,
    },
    { name: "zero", config: { TRAPGAINT_EXPERIMENTAL_OUTPUT_TOKEN_MAX: "0" }, expected: undefined },
    { name: "negative", config: { TRAPGAINT_EXPERIMENTAL_OUTPUT_TOKEN_MAX: "-1" }, expected: undefined },
    {
      name: "non-integer",
      config: { TRAPGAINT_EXPERIMENTAL_OUTPUT_TOKEN_MAX: "1.5" },
      expected: undefined,
    },
  ]) {
    it.effect(`parses outputTokenMax from config: ${input.name}`, () =>
      Effect.gen(function* () {
        const flags = yield* readFlags.pipe(Effect.provide(fromConfig(input.config)))

        expect(flags.outputTokenMax).toBe(input.expected)
      }),
    )
  }

  it.effect("layer ignores the active ConfigProvider for omitted test overrides", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(
        Effect.provide(RuntimeFlags.layer()),
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              TRAPGAINT_PURE: "true",
              TRAPGAINT_DISABLE_DEFAULT_PLUGINS: "true",
              TRAPGAINT_DISABLE_EXTERNAL_SKILLS: "true",
              TRAPGAINT_DISABLE_LSP_DOWNLOAD: "true",
              TRAPGAINT_EXPERIMENTAL: "true",
              TRAPGAINT_ENABLE_EXA: "true",
              TRAPGAINT_EXPERIMENTAL_BASH_DEFAULT_TIMEOUT_MS: "1234",
              TRAPGAINT_CLIENT: "desktop",
            }),
          ),
        ),
      )

      expect(flags.pure).toBe(false)
      expect(flags.disableDefaultPlugins).toBe(false)
      expect(flags.disableEmbeddedWebUi).toBe(false)
      expect(flags.disableExternalSkills).toBe(false)
      expect(flags.disableLspDownload).toBe(false)
      expect(flags.disableClaudeCodePrompt).toBe(false)
      expect(flags.disableClaudeCodeSkills).toBe(false)
      expect(flags.enableExa).toBe(false)
      expect(flags.experimentalIconDiscovery).toBe(false)
      expect(flags.experimentalOxfmt).toBe(false)
      expect(flags.outputTokenMax).toBeUndefined()
      expect(flags.bashDefaultTimeoutMs).toBeUndefined()
      expect(flags.client).toBe("cli")
    }),
  )

  it.effect("TRAPGAINT_POWER enables the capability tools in one switch", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_POWER: "true" })))

      const profile = {
        experimentalUnifiedExec: flags.experimentalUnifiedExec,
        experimentalNotebookTool: flags.experimentalNotebookTool,
        experimentalPlanMode: flags.experimentalPlanMode,
        experimentalMemoryTool: flags.experimentalMemoryTool,
        experimentalBackgroundSubagents: flags.experimentalBackgroundSubagents,
        experimentalTaskBoard: flags.experimentalTaskBoard,
        experimentalSendMessage: flags.experimentalSendMessage,
        experimentalCompactTool: flags.experimentalCompactTool,
        experimentalScheduleTool: flags.experimentalScheduleTool,
        experimentalWorktreeTools: flags.experimentalWorktreeTools,
        experimentalMcpAuth: flags.experimentalMcpAuth,
      }
      for (const [name, value] of Object.entries(profile)) expect(value, `${name} is off`).toBe(true)

      // Deliberately outside the profile: deferred tools take MCP schemas *out* of the
      // request, code mode is unfinished, and the formatter flag changes output rather
      // than adding a capability. The power switch is not an alias for EXPERIMENTAL.
      expect(flags.experimentalDeferredTools).toBe(false)
      expect(flags.experimentalCodeMode).toBe(false)
      expect(flags.experimentalOxfmt).toBe(false)
    }),
  )

  it.effect("a specific flag still overrides the power profile", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(
        Effect.provide(fromConfig({ TRAPGAINT_POWER: "true", TRAPGAINT_EXPERIMENTAL_MEMORY_TOOL: "false" })),
      )

      expect(flags.experimentalMemoryTool).toBe(false)
      expect(flags.experimentalUnifiedExec).toBe(true)
    }),
  )

  it.effect("ships the read-only lsp tool and task forks without a flag", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({})))

      expect(flags.experimentalLspTool).toBe(true)
      expect(flags.experimentalForkSubagents).toBe(true)
      // Two more arguments to a tool that already ships, so they ride the same rule as
      // fork: on by default, and an operator who wants one model per session can say so.
      expect(flags.experimentalSubagentModel).toBe(true)
    }),
  )

  it.effect("lsp and fork can still be turned off explicitly", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(
        Effect.provide(
          fromConfig({
            TRAPGAINT_EXPERIMENTAL_LSP_TOOL: "false",
            TRAPGAINT_EXPERIMENTAL_FORK_SUBAGENTS: "false",
            TRAPGAINT_EXPERIMENTAL_SUBAGENT_MODEL: "false",
          }),
        ),
      )

      expect(flags.experimentalLspTool).toBe(false)
      expect(flags.experimentalForkSubagents).toBe(false)
      expect(flags.experimentalSubagentModel).toBe(false)
    }),
  )

  it.effect("disableWebSearch defaults to false and reads TRAPGAINT_DISABLE_WEBSEARCH", () =>
    Effect.gen(function* () {
      const off = yield* readFlags.pipe(Effect.provide(fromConfig({})))
      const on = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_DISABLE_WEBSEARCH: "true" })))

      expect(off.disableWebSearch).toBe(false)
      expect(on.disableWebSearch).toBe(true)
    }),
  )

  it.effect("disableClaudeCodeSkills defaults to false", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({})))

      expect(flags.disableClaudeCodeSkills).toBe(false)
    }),
  )

  it.effect("disableClaudeCodeSkills reads TRAPGAINT_DISABLE_CLAUDE_CODE_SKILLS", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_DISABLE_CLAUDE_CODE_SKILLS: "true" })))

      expect(flags.disableClaudeCodeSkills).toBe(true)
    }),
  )

  it.effect("disableClaudeCodeSkills inherits TRAPGAINT_DISABLE_CLAUDE_CODE", () =>
    Effect.gen(function* () {
      const flags = yield* readFlags.pipe(Effect.provide(fromConfig({ TRAPGAINT_DISABLE_CLAUDE_CODE: "true" })))

      expect(flags.disableClaudeCodeSkills).toBe(true)
    }),
  )

  for (const input of [
    { name: "absent", config: {}, expected: undefined },
    { name: "a path", config: { TRAPGAINT_WEB_UI_DIR: "/srv/ui" }, expected: "/srv/ui" },
    // An operator who exports the variable empty means "not set", not "serve the cwd".
    { name: "empty", config: { TRAPGAINT_WEB_UI_DIR: "" }, expected: undefined },
    { name: "whitespace", config: { TRAPGAINT_WEB_UI_DIR: "   " }, expected: undefined },
    { name: "padded", config: { TRAPGAINT_WEB_UI_DIR: "  /srv/ui  " }, expected: "/srv/ui" },
  ]) {
    it.effect(`parses webUiDir from config: ${input.name}`, () =>
      Effect.gen(function* () {
        const flags = yield* readFlags.pipe(Effect.provide(fromConfig(input.config)))

        expect(flags.webUiDir).toBe(input.expected)
      }),
    )
  }
})
