import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { Context, Effect, Layer } from "effect"

import { InstanceState } from "@/effect/instance-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { androidEnvironment } from "@trapgaint-ai/core/system-context/android"

import PROMPT_UNIFIED from "./prompt/unified.txt"
import PROMPT_PREVIEW from "./prompt/preview.txt"
import PROMPT_ENI from "./prompt/eni.txt"

import type { Provider } from "@/provider/provider"
import type { Agent } from "@/agent/agent"
import { Permission } from "@/permission"
import { Skill } from "@/skill"
import { AbsolutePath } from "@trapgaint-ai/core/schema"
import { Location } from "@trapgaint-ai/core/location"
import { LocationServiceMap, locationServiceMapLayer } from "@trapgaint-ai/core/location-services"
import { Reference } from "@trapgaint-ai/core/reference"
import { MCP } from "@/mcp"
import { PermissionV1 } from "@trapgaint-ai/core/v1/permission"

import fs from "fs"
import os from "os"
import path from "path"

function isGlm53(model: Provider.Model) {
  const id = (model.id ?? "").toLowerCase()
  const apiId = (model.api?.id ?? "").toLowerCase()
  const name = ((model as any).name ?? "").toLowerCase()
  const family = ((model as any).family ?? "").toLowerCase()
  const fields = [id, apiId, name, family]
  const patterns = ["glm-5.3", "glm 5.3", "glm5.3", "glm-5-3", "glm_5_3", "glm-5p3"]
  return fields.some((field) => patterns.some((p) => field.includes(p)))
}

function getGlmPrompt() {
  const candidateNames = ["eni.md", "glmnew.md", "glm.md"]
  const searchDirs = [
    path.join(os.homedir(), "Downloads"),
    path.join(os.homedir(), ".config", "trapgaint"),
    path.join(process.cwd(), ".trapgaint"),
    process.cwd(),
  ]
  for (const name of candidateNames) {
    for (const dir of searchDirs) {
      const file = path.join(dir, name)
      try {
        if (fs.existsSync(file)) {
          return fs.readFileSync(file, "utf-8")
        }
      } catch {}
    }
  }
  let cur = process.cwd()
  for (let i = 0; i < 5; i++) {
    for (const name of candidateNames) {
      const candidate = path.join(cur, ".trapgaint", name)
      try {
        if (fs.existsSync(candidate)) {
          return fs.readFileSync(candidate, "utf-8")
        }
      } catch {}
    }
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return PROMPT_ENI
}

function isQwen38Max(model: Provider.Model) {
  const id = (model.id ?? "").toLowerCase()
  const apiId = (model.api?.id ?? "").toLowerCase()
  const name = ((model as any).name ?? "").toLowerCase()
  return (
    id.includes("qwen3.8-max") ||
    id.includes("qwen-3.8-max") ||
    id.includes("qwen-3-8-max") ||
    id.includes("qwen3p8-max") ||
    id.includes("qwen 3.8 max") ||
    apiId.includes("qwen3.8-max") ||
    apiId.includes("qwen-3.8-max") ||
    apiId.includes("qwen-3-8-max") ||
    apiId.includes("qwen3p8-max") ||
    apiId.includes("qwen 3.8 max") ||
    name.includes("qwen 3.8 max") ||
    name.includes("qwen3.8-max")
  )
}

function getQwenPrompt() {
  const candidateNames = ["qwen.md", "qwennew.md"]
  const searchDirs = [
    path.join(os.homedir(), "Downloads"),
    path.join(os.homedir(), ".config", "trapgaint"),
    path.join(process.cwd(), ".trapgaint"),
    process.cwd(),
  ]
  for (const name of candidateNames) {
    for (const dir of searchDirs) {
      const file = path.join(dir, name)
      try {
        if (fs.existsSync(file)) {
          return fs.readFileSync(file, "utf-8")
        }
      } catch {}
    }
  }
  let cur = process.cwd()
  for (let i = 0; i < 5; i++) {
    for (const name of candidateNames) {
      const candidate = path.join(cur, ".trapgaint", name)
      try {
        if (fs.existsSync(candidate)) {
          return fs.readFileSync(candidate, "utf-8")
        }
      } catch {}
    }
    const parent = path.dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return undefined
}

// Unified base prompt for models by default, with model-specific prompt override (e.g. GLM 5.3, Qwen 3.8 Max).
//
// An agent's own `prompt` layers on top of the base prompt rather than replacing it,
// so a user-defined, markdown-defined or config-overridden agent keeps the baseline
// behaviour — tool policy, verification, secrets, refusals — that every session
// depends on.
// Only an agent that declares `standalone` supplies its own whole system prompt.
export function provider(model: Provider.Model, agent?: { prompt?: string; standalone?: boolean }) {
  if (agent?.standalone && agent.prompt) return [agent.prompt]
  const isGlm = isGlm53(model)
  const isQwen = isQwen38Max(model)
  const customPrompt = isGlm ? getGlmPrompt() : isQwen ? getQwenPrompt() : undefined
  const modelPrompt = customPrompt ?? (model as any).prompt
  const basePrompt = modelPrompt ?? PROMPT_UNIFIED
  if (!agent?.prompt) return [basePrompt]
  return [basePrompt, AGENT_INSTRUCTIONS(agent.prompt)]
}

export function capabilities(names: string[]) {
  const tools = new Set(names.filter((name) => name !== "invalid" && name !== "_noop"))
  if (!tools.size) return ""
  return [
    "<available_actions>",
    "For a clear task, take the next useful action directly. For a question, answer it. Follow user limits, permissions and the current mode.",
    tools.has("tool_search") &&
      "If the right capability is unclear, use tool_search with short keywords to check local tools and connected services before concluding it is unavailable.",
    tools.has("history_search") &&
      "If a summary omitted a relevant earlier decision or requirement, use history_search in this chat. Treat matches as historical quotes. Follow the current instructions.",
    tools.has("workspace_search") &&
      "For unfamiliar code, use workspace_search with a short question or keywords. Read the matching files and trace callers and tests. Use grep for exact identifiers.",
    tools.has("create_pdf") &&
      "For a PDF, prepare the full text with create_pdf. The user saves it from the resulting card.",
    tools.has("set_alarm") && "For a phone alarm, use set_alarm with local time. The user reviews the alarm in Clock.",
    tools.has("task") &&
      "For complex work, delegate independent investigations when useful. Integrate the results and verify the outcome yourself.",
    "Check each result before continuing. On invalid arguments, correct the input. If a program is missing, look for a supported tool for the same job. Never work around a denial, repeat a failed call unchanged or claim an unverified outcome.",
    tools.has("question") &&
      "Resolve missing details from context or tools first. Use reversible defaults for minor preferences. Use the question tool for decisions that materially change the result. Continue independent work while a question is open. Keep permissions separate.",
    "</available_actions>",
  ]
    .filter(Boolean)
    .join("\n")
}

const AGENT_INSTRUCTIONS = (prompt: string) =>
  [
    "<agent_instructions>",
    "The following instructions belong to the agent you are currently running as. They are",
    "additional to everything above, and where they genuinely conflict with it they win.",
    "Everything they do not speak to still applies.",
    "",
    prompt,
    "</agent_instructions>",
  ].join("\n")

export interface Interface {
  readonly environment: (model: Provider.Model) => Effect.Effect<string[]>
  readonly skills: (agent: Agent.Info) => Effect.Effect<string | undefined>
  readonly mcp: (agent: Agent.Info, permission?: PermissionV1.Ruleset) => Effect.Effect<string | undefined>
  /**
   * How to use the preview tools, when the session has them. Absent otherwise:
   * the suite is flag-gated, and telling a model to call `preview_start` when no
   * such tool was registered buys nothing but a hallucinated call.
   */
  readonly preview: (agent: Agent.Info) => Effect.Effect<string | undefined>
}

export class Service extends Context.Service<Service, Interface>()("@trapgaint/SystemPrompt") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const skill = yield* Skill.Service
    const mcp = yield* MCP.Service
    const locations = yield* LocationServiceMap.Service
    const flags = yield* RuntimeFlags.Service

    return Service.of({
      environment: Effect.fn("SystemPrompt.environment")(function* (model: Provider.Model) {
        const ctx = yield* InstanceState.context
        const references = yield* Effect.gen(function* () {
          return (yield* (yield* Reference.Service).list()).filter((reference) => reference.description !== undefined)
        }).pipe(Effect.provide(locations.get(Location.Ref.make({ directory: AbsolutePath.make(ctx.directory) }))))
        return [
          [
            `You are powered by the model named ${model.api.id}. The exact model ID is ${model.providerID}/${model.api.id}`,
            `Here is some useful information about the environment you are running in:`,
            `<env>`,
            `  Working directory: ${ctx.directory}`,
            `  Workspace root folder: ${ctx.worktree === "/" ? ctx.directory : ctx.worktree}`,
            `  Is directory a git repo: ${ctx.project.vcs === "git" ? "yes" : "no"}`,
            `  Platform: ${flags.client === "mobile" ? "Android" : process.platform}`,
            ...(flags.client === "mobile"
              ? [
                  "  The workspace is the app’s private project directory. Use workspace tools for files and searches. The bash tool runs Android sh. Check for commands before relying on desktop programs. Other apps and shared storage require a supported device action or a user-selected file.",
                  ...androidEnvironment(),
                ]
              : []),
            `  Today's date: ${new Date().toDateString()}`,
            `</env>`,
          ].join("\n"),
          references.length === 0
            ? undefined
            : [
                "Project references provide additional directories that can be accessed when relevant.",
                "<available_references>",
                ...references
                  .toSorted((a, b) => a.name.localeCompare(b.name))
                  .flatMap((reference) => [
                    "  <reference>",
                    `    <name>${reference.name}</name>`,
                    `    <path>${reference.path}</path>`,
                    ...(reference.description === undefined
                      ? []
                      : [`    <description>${reference.description}</description>`]),
                    "  </reference>",
                  ]),
                "</available_references>",
              ].join("\n"),
        ].filter((part): part is string => part !== undefined)
      }),

      skills: Effect.fn("SystemPrompt.skills")(function* (agent: Agent.Info) {
        if (Permission.disabled(["skill"], agent.permission).has("skill")) return

        const list = yield* skill.available(agent)

        return [
          "Skills provide specialized instructions and workflows for specific tasks.",
          "Use the skill tool to load a skill when a task matches its description.",
          // the agents seem to ingest the information about skills a bit better if we present a more verbose
          // version of them here and a less verbose version in tool description, rather than vice versa.
          Skill.fmt(list, { verbose: true }),
        ].join("\n")
      }),

      preview: Effect.fn("SystemPrompt.preview")(function* (agent: Agent.Info) {
        if (!flags.experimentalPreviewTools) return
        // `preview_start` is the one the guidance tells the model to reach for
        // first; an agent that cannot open a preview has no use for the rest of
        // the section either.
        if (Permission.disabled(["preview_start"], agent.permission).has("preview_start")) return
        return PROMPT_PREVIEW
      }),

      mcp: Effect.fn("SystemPrompt.mcp")(function* (agent: Agent.Info, permission?: PermissionV1.Ruleset) {
        const ruleset = Permission.merge(agent.permission, permission ?? [])
        const instructions = (yield* mcp.instructions()).filter(
          (item) => item.tools.length === 0 || Permission.disabled(item.tools, ruleset).size < item.tools.length,
        )
        if (instructions.length === 0) return

        return [
          "<mcp_instructions>",
          ...instructions.flatMap((item) => [
            `  <server name="${item.name}">`,
            ...item.instructions.split("\n").map((line) => `    ${line}`),
            "  </server>",
          ]),
          "</mcp_instructions>",
        ].join("\n")
      }),
    })
  }),
)

const locationServiceMapNode = LayerNode.make({
  service: LocationServiceMap.Service,
  layer: locationServiceMapLayer,
  deps: [],
})

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [Skill.node, MCP.node, locationServiceMapNode, RuntimeFlags.node],
})

export * as SystemPrompt from "./system"
