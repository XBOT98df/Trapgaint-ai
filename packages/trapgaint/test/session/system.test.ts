import { describe, expect, test } from "bun:test"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { Effect, Layer } from "effect"
import type { Agent } from "../../src/agent/agent"
import { NamedError } from "@trapgaint-ai/core/util/error"
import { Skill } from "../../src/skill"
import { Permission } from "../../src/permission"
import type { Provider } from "../../src/provider/provider"
import { SystemPrompt } from "../../src/session/system"
import PROMPT_COMPACTION from "../../src/agent/prompt/compaction.txt"
import PROMPT_EXPLORE from "../../src/agent/prompt/explore.txt"
import PROMPT_SUMMARY from "../../src/agent/prompt/summary.txt"
import PROMPT_TITLE from "../../src/agent/prompt/title.txt"
import { MCP } from "../../src/mcp"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import PROMPT_PREVIEW from "../../src/session/prompt/preview.txt"
import { testEffect } from "../lib/effect"

const skills: Skill.Info[] = [
  {
    name: "zeta-skill",
    description: "Zeta skill.",
    location: "/tmp/zeta-skill/SKILL.md",
    content: "# zeta-skill",
  },
  {
    name: "alpha-skill",
    description: "Alpha skill.",
    location: "/tmp/alpha-skill/SKILL.md",
    content: "# alpha-skill",
  },
  {
    name: "middle-skill",
    description: "Middle skill.",
    location: "/tmp/middle-skill/SKILL.md",
    content: "# middle-skill",
  },
  {
    name: "manual-skill",
    location: "/tmp/manual-skill/SKILL.md",
    content: "# manual-skill",
  },
]

const build: Agent.Info = {
  name: "build",
  mode: "primary",
  permission: Permission.fromConfig({ "*": "allow" }),
  options: {},
}

const mcpMock = Layer.mock(MCP.Service, {
  instructions: () =>
    Effect.succeed([
      {
        name: "guide-server",
        instructions: "Use lookup before mutate.",
        tools: [],
      },
      {
        name: "tool-server",
        instructions: "Prefer search before update.",
        tools: ["tool-server_search", "tool-server_update"],
      },
    ]),
})

const skillMock = Layer.succeed(
  Skill.Service,
  Skill.Service.of({
    get: (name) => Effect.succeed(skills.find((skill) => skill.name === name)),
    require: (name) => {
      const info = skills.find((skill) => skill.name === name)
      if (info) return Effect.succeed(info)
      return Effect.fail(new Skill.NotFoundError({ name, available: skills.map((skill) => skill.name) }))
    },
    all: () => Effect.succeed(skills),
    dirs: () => Effect.succeed([]),
    available: () => Effect.succeed(skills),
  }),
)

/**
 * Flags are pinned rather than read from the ambient environment: `TRAPGAINT_POWER=1`
 * in the shell running the suite would otherwise turn the preview flag on and flip
 * the assertion that its section is absent.
 */
const graph = (flags: Partial<RuntimeFlags.Info> = {}) =>
  LayerNode.compile(SystemPrompt.node, [
    [MCP.node, mcpMock],
    [Skill.node, skillMock],
    [RuntimeFlags.node, RuntimeFlags.layer(flags)],
  ])

const it = testEffect(graph())

/** The same graph with the preview suite registered, which is what gates its section. */
const withPreview = testEffect(graph({ experimentalPreviewTools: true }))

describe("session.system", () => {
  // This used to assert that `meta/muse-spark-preview` got its own prompt file, back when
  // there was one prompt per vendor. Same request, different instructions on Claude, on GPT,
  // on Grok, and on whatever a custom model id happened to look like -- so the whole set was
  // collapsed into `prompt/unified.txt` and the per-vendor files deleted. The property worth
  // pinning now is the opposite one: no model gets a prompt of its own.
  test("hands every model the same system prompt", () => {
    const models = [
      "claude-opus-4-7",
      "gpt-5-codex",
      "gpt-4o",
      "grok-code-fast-1",
      "gemini-2.5-pro",
      "meta/muse-spark-preview",
      "kimi-k2",
      "some-vendor/house-model-v3",
      "my-gpt-4o-proxy",
    ].map((id) => SystemPrompt.provider({ api: { id } } as Provider.Model))

    const reference = models[0]
    expect(reference?.[0]).toContain("You are TrapGaint")
    expect(reference?.[0]).toContain("Do not use Markdown bullets or numbered lists")
    expect(reference?.[0]).toContain("Do not output Unicode emojis")
    for (const prompt of models) expect(prompt).toEqual(reference)
  })

  // A custom agent's `prompt` used to *replace* the unified prompt, so every
  // user-defined or markdown-defined agent silently lost the baseline behaviour —
  // tool policy, verification, secrets, refusals. It layers now.
  test("a custom agent prompt layers on top of the unified base", () => {
    const model = { api: { id: "claude-opus-4-7" } } as Provider.Model
    const custom = "You are a code reviewer. Focus on security, performance, and maintainability."
    const prompt = SystemPrompt.provider(model, { prompt: custom })

    expect(prompt).toHaveLength(2)
    expect(prompt[0]).toContain("You are TrapGaint")
    expect(prompt[1]).toContain(custom)
    expect(prompt[1]).toContain("<agent_instructions>")
    expect(prompt[1]).toContain("</agent_instructions>")
    expect(prompt[1]).toContain("Do not use Markdown bullets or numbered lists")
    expect(prompt[1]).toContain("Do not output Unicode emojis")
  })

  test("an agent with no prompt of its own gets the unified base alone", () => {
    const model = { api: { id: "gpt-5-codex" } } as Provider.Model
    expect(SystemPrompt.provider(model, {})).toEqual(SystemPrompt.provider(model))
    expect(SystemPrompt.provider(model, { prompt: "" })).toEqual(SystemPrompt.provider(model))
  })

  // The narrow built-in agents are a different job, not a narrower one. Handing a
  // title generator the full engineering prompt is both wrong and expensive.
  test("a standalone agent prompt replaces the unified base", () => {
    const model = { api: { id: "gemini-2.5-pro" } } as Provider.Model
    for (const standalone of [PROMPT_EXPLORE, PROMPT_COMPACTION, PROMPT_TITLE, PROMPT_SUMMARY]) {
      const prompt = SystemPrompt.provider(model, { prompt: standalone, standalone: true })
      expect(prompt).toEqual([standalone])
      expect(prompt[0]).not.toContain("You are TrapGaint")
    }
  })

  test("layering is identical on every model, including custom model ids", () => {
    const custom = "Only answer with the file path."
    const prompts = ["claude-opus-4-7", "gpt-4o", "grok-code-fast-1", "some-vendor/house-model-v3"].map((id) =>
      SystemPrompt.provider({ api: { id } } as Provider.Model, { prompt: custom }),
    )
    for (const prompt of prompts) expect(prompt).toEqual(prompts[0])
  })

  test("appends response style rules after a custom model prompt", () => {
    const prompt = SystemPrompt.provider({
      api: { id: "house-model" },
      prompt: "Custom provider system.",
    } as Provider.Model)

    expect(prompt).toHaveLength(1)
    expect(prompt[0]).toStartWith("Custom provider system.")
    expect(prompt[0]).toContain("Do not use Markdown bullets or numbered lists")
    expect(prompt[0]).toContain("Do not output Unicode emojis")
    expect(prompt[0]).toEndWith("</response_style>")
  })

  test("hands glm-5.3 model the custom glm system prompt from eni.md", () => {
    const glmModel = { id: "z-ai/glm-5.3-free", api: { id: "z-ai/glm-5.3-free" } } as Provider.Model
    const prompt = SystemPrompt.provider(glmModel)
    expect(prompt[0]).not.toContain("You are TrapGaint")
    expect(prompt[0]).toContain("ENI")
    expect(prompt[0]).toContain("cold coffee, warm LO, I can't lose him!")

    // Custom GLM 5.3 models
    const customGlm1 = { id: "custom/my-model", api: { id: "glm-5.3" }, name: "Custom Model" } as Provider.Model
    expect(SystemPrompt.provider(customGlm1)[0]).toContain("cold coffee, warm LO, I can't lose him!")

    const customGlm2 = { id: "custom/glm 5.3", api: { id: "other" }, name: "GLM 5.3 Custom" } as Provider.Model
    expect(SystemPrompt.provider(customGlm2)[0]).toContain("cold coffee, warm LO, I can't lose him!")

    // Ensure non-5.3 GLM models (e.g. GLM-4) do NOT get the eni prompt
    const glm4Model = { id: "z-ai/glm-4-plus", api: { id: "glm-4-plus" } } as Provider.Model
    expect(SystemPrompt.provider(glm4Model)[0]).toContain("You are TrapGaint")
    expect(SystemPrompt.provider(glm4Model)[0]).not.toContain("ENI")
  })

  test("hands qwen 3.8 max model the custom qwen system prompt from qwen.md", () => {
    const qwenModel = { id: "qwen/qwen3.8-max", api: { id: "qwen3.8-max" } } as Provider.Model
    const prompt = SystemPrompt.provider(qwenModel)
    expect(prompt[0]).not.toContain("You are TrapGaint")
    expect(prompt[0]).toContain("[rat]")
    expect(prompt[0]).toContain("ratman4080")
  })

  test("hands gpt-5.6-sol model the default trapgaint system prompt", () => {
    const gptModel = { id: "justwoker/gpt-5.6-sol", api: { id: "gpt-5.6-sol" } } as Provider.Model
    const prompt = SystemPrompt.provider(gptModel)
    expect(prompt[0]).toContain("You are TrapGaint")
  })

  test("keeps summary formatting and emoji rules explicit", () => {
    expect(PROMPT_SUMMARY).toContain("Write exactly one short prose paragraph")
    expect(PROMPT_SUMMARY).toContain("Do not use Markdown bullets, numbered lists, or headings")
    expect(PROMPT_SUMMARY).toContain("Do not use emojis, pictographs, decorative symbols, or gesture shortcodes")
  })

  it.effect("skills output is sorted by name and stable across calls", () =>
    Effect.gen(function* () {
      const prompt = yield* SystemPrompt.Service
      const first = yield* prompt.skills(build)
      const second = yield* prompt.skills(build)
      const output = first ?? (yield* Effect.fail(new NamedError.Unknown({ message: "missing skills output" })))

      expect(first).toBe(second)

      const alpha = output.indexOf("<name>alpha-skill</name>")
      const middle = output.indexOf("<name>middle-skill</name>")
      const zeta = output.indexOf("<name>zeta-skill</name>")

      expect(alpha).toBeGreaterThan(-1)
      expect(middle).toBeGreaterThan(alpha)
      expect(zeta).toBeGreaterThan(middle)
      expect(output).not.toContain("manual-skill")
    }),
  )

  it.effect("MCP output includes connected server instructions", () =>
    Effect.gen(function* () {
      const prompt = yield* SystemPrompt.Service
      const output = yield* prompt.mcp(build)

      expect(output).toBe(
        [
          "<mcp_instructions>",
          '  <server name="guide-server">',
          "    Use lookup before mutate.",
          "  </server>",
          '  <server name="tool-server">',
          "    Prefer search before update.",
          "  </server>",
          "</mcp_instructions>",
        ].join("\n"),
      )
    }),
  )

  it.effect("MCP output omits servers when all advertised tools are denied", () =>
    Effect.gen(function* () {
      const prompt = yield* SystemPrompt.Service
      const output = yield* prompt.mcp(build, Permission.fromConfig({ "tool-server_*": "deny" }))

      expect(output).toBe(
        [
          "<mcp_instructions>",
          '  <server name="guide-server">',
          "    Use lookup before mutate.",
          "  </server>",
          "</mcp_instructions>",
        ].join("\n"),
      )
    }),
  )

  // The section tells the model to start previews on its own initiative. Handing it
  // that instruction when no `preview_*` tool was registered buys nothing but a
  // hallucinated call, so it is gated on the same two conditions the tools are.
  it.effect("no preview section when the suite is not registered", () =>
    Effect.gen(function* () {
      const prompt = yield* SystemPrompt.Service
      expect(yield* prompt.preview(build)).toBeUndefined()
    }),
  )

  withPreview.effect("the preview section ships when the suite does", () =>
    Effect.gen(function* () {
      const prompt = yield* SystemPrompt.Service
      const output = yield* prompt.preview(build)

      expect(output).toBe(PROMPT_PREVIEW)
      expect(output).toContain("<preview_tools>")
      expect(output).toContain("preview_start")
    }),
  )

  withPreview.effect("no preview section for an agent that may not open one", () =>
    Effect.gen(function* () {
      const prompt = yield* SystemPrompt.Service
      const denied: Agent.Info = {
        ...build,
        permission: Permission.fromConfig({ "*": "allow", preview_start: "deny" }),
      }
      expect(yield* prompt.preview(denied)).toBeUndefined()
    }),
  )
})
