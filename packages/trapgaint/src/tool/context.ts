import { Effect, Schema } from "effect"
import { Config } from "@/config/config"
import { RuntimeFlags } from "@/effect/runtime-flags"
import type { Provider } from "@/provider/provider"
import { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { usable } from "@/session/overflow"
import DESCRIPTION from "./context.txt"
import * as Tool from "./tool"

export const Parameters = Schema.Struct({
  breakdown: Schema.optional(Schema.Boolean).annotate({
    description:
      "Include an estimated breakdown of which parts of the transcript are consuming the window. Defaults to false.",
  }),
})

/** Rough chars-per-token used only for the relative breakdown, never for the totals. */
const CHARS_PER_TOKEN = 4
const BREAKDOWN_ROWS = 8

function asModel(extra: Tool.Context["extra"]): Provider.Model | undefined {
  const model = extra?.["model"]
  if (!model || typeof model !== "object") return undefined
  if (!("limit" in model) || typeof model.limit !== "object" || model.limit === null) return undefined
  if (!("context" in model.limit) || typeof model.limit.context !== "number") return undefined
  return model as Provider.Model
}

/**
 * Provider token accounting only lands on assistant messages once a step
 * finishes, so the freshest real number is the last assistant message that
 * reported a non-zero count. Anything after that is this turn, which no
 * provider has billed yet.
 */
function lastReportedTokens(messages: SessionV1.WithParts[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const info = messages[i]?.info
    if (info?.role !== "assistant") continue
    const tokens = info.tokens
    const count = total(tokens)
    if (count > 0) return { tokens, count, messageID: info.id }
  }
  return undefined
}

function total(tokens: SessionV1.Assistant["tokens"]) {
  return tokens.total || tokens.input + tokens.output + tokens.cache.read + tokens.cache.write
}

function percent(part: number, whole: number) {
  if (whole <= 0) return 0
  return Math.min(100, Math.round((part / whole) * 1000) / 10)
}

function estimate(text: string) {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

/**
 * Ranks what the transcript is spending its window on. Tool calls are keyed by
 * tool name so ten reads show up as one line worth 10x, which is the shape that
 * actually tells you what to stop doing.
 */
function consumers(messages: SessionV1.WithParts[]) {
  const tally = new Map<string, { tokens: number; count: number }>()
  const add = (key: string, text: string) => {
    if (!text) return
    const entry = tally.get(key) ?? { tokens: 0, count: 0 }
    entry.tokens += estimate(text)
    entry.count += 1
    tally.set(key, entry)
  }

  for (const message of messages) {
    const role = message.info.role
    for (const part of message.parts) {
      if (part.type === "text") add(role === "user" ? "user messages" : "assistant messages", part.text)
      else if (part.type === "reasoning") add("reasoning", part.text)
      else if (part.type === "tool") {
        const state = part.state
        if (state.status === "completed") add(`${part.tool} output`, state.output)
        else if (state.status === "error") add(`${part.tool} errors`, state.error)
      }
    }
  }

  return [...tally.entries()]
    .map(([label, entry]) => ({ label, ...entry }))
    .toSorted((a, b) => b.tokens - a.tokens)
    .slice(0, BREAKDOWN_ROWS)
}

export const ContextTool = Tool.define(
  "context_remaining",
  Effect.gen(function* () {
    const config = yield* Config.Service
    const flags = yield* RuntimeFlags.Service
    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: { breakdown?: boolean }, ctx: Tool.Context) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "context_remaining",
            patterns: ["*"],
            always: ["*"],
            metadata: {},
          })

          const cfg = yield* config.get()
          const model = asModel(ctx.extra)
          const reported = lastReportedTokens(ctx.messages)
          const used = reported?.count ?? 0

          const window = model?.limit.context ?? 0
          const budget = model ? usable({ cfg, model, outputTokenMax: flags.outputTokenMax }) : 0
          const remaining = Math.max(0, budget - used)
          const usedPercent = percent(used, budget)
          const auto = cfg.compaction?.auto !== false

          const lines: string[] = []
          if (!model) {
            lines.push("Context window is unknown for the current model, so no budget can be reported.")
          } else if (window === 0 || budget === 0) {
            lines.push(
              `Model ${model.name} does not publish a context window, so this session has no compaction threshold.`,
            )
          } else {
            lines.push(`Model: ${model.name} (${model.providerID}/${model.id})`)
            lines.push(`Context window: ${window.toLocaleString()} tokens`)
            lines.push(
              `Usable before compaction: ${budget.toLocaleString()} tokens (window minus the reply and compaction reserve)`,
            )
            lines.push(`Used: ${used.toLocaleString()} tokens (${usedPercent}% of usable)`)
            lines.push(`Remaining: ${remaining.toLocaleString()} tokens`)
            if (reported)
              lines.push(
                `Counted from: input ${reported.tokens.input.toLocaleString()}, output ${reported.tokens.output.toLocaleString()}, cache read ${reported.tokens.cache.read.toLocaleString()}, cache write ${reported.tokens.cache.write.toLocaleString()}`,
              )
            else lines.push("No step has been billed yet in this session, so used tokens are reported as 0.")
            lines.push("")
            if (!auto) lines.push("Automatic compaction is disabled; overflowing the window will fail the request.")
            else if (remaining === 0) lines.push("Compaction is due: the next step will summarise the session.")
            else if (usedPercent >= 80)
              lines.push("Compaction is close. Prefer delegating wide reads and keeping new output small.")
            else lines.push("There is room to work normally.")
          }

          const breakdown = params.breakdown ? consumers(ctx.messages) : []
          if (breakdown.length) {
            const widest = Math.max(...breakdown.map((row) => row.label.length))
            lines.push("")
            lines.push("Estimated heaviest consumers (from transcript text length, not tokenized):")
            for (const row of breakdown) {
              lines.push(
                `  ${row.label.padEnd(widest)}  ~${row.tokens.toLocaleString().padStart(9)} tokens  (${row.count} ${row.count === 1 ? "part" : "parts"})`,
              )
            }
          }

          return {
            title: model && budget ? `${usedPercent}% used - ${remaining.toLocaleString()} left` : "context",
            metadata: {
              window,
              usable: budget,
              used,
              remaining,
              usedPercent,
              auto,
              model: model ? { id: model.id, providerID: model.providerID, name: model.name } : undefined,
              breakdown,
            },
            output: lines.join("\n"),
          }
        }).pipe(Effect.orDie),
    }
  }),
)
