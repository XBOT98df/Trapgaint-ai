import { Effect } from "effect"
import type { SessionV1 } from "@trapgaint-ai/core/v1/session"
import type { Session } from "@/session/session"
import type { SessionID } from "@/session/schema"

/**
 * What a task cost, so the caller can decide whether the next fan-out is worth running
 * at that price. The job registry times a run but records nothing about what it spent,
 * so the counters come from the child session's own messages -- which means one module
 * owns them and a task's result, a background notification, and an `agent_list` row can
 * never quote three different numbers for the same subagent.
 */
export type TaskUsage = { duration_ms?: number; tokens?: number; tool_uses?: number }

/** "2h 14m" -- the same words `current_time` uses, so two rows never disagree. */
export function duration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rest = minutes - hours * 60
  if (hours < 24) return rest ? `${hours}h ${rest}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  const restHours = hours - days * 24
  return restHours ? `${days}d ${restHours}h` : `${days}d`
}

/** Absent when there is nothing to report, so nobody renders an empty block. */
export function renderUsage(usage: TaskUsage) {
  const lines = [
    usage.duration_ms === undefined
      ? undefined
      : `<duration_ms>${Math.max(0, Math.round(usage.duration_ms))}</duration_ms>`,
    usage.tokens === undefined ? undefined : `<total_tokens>${usage.tokens}</total_tokens>`,
    usage.tool_uses === undefined ? undefined : `<tool_uses>${usage.tool_uses}</tool_uses>`,
  ].filter((line): line is string => line !== undefined)
  if (lines.length === 0) return undefined
  return ["<usage>", ...lines, "</usage>"].join("\n")
}

/** "12.3k" -- a row is scanned, not summed, so the exact digit count is noise. */
function compact(value: number) {
  if (value < 1000) return String(value)
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`
  return `${(value / 1_000_000).toFixed(1)}M`
}

/** One line for a list row: "12.3k tokens, 7 tool calls". */
export function summarizeUsage(usage: Pick<TaskUsage, "tokens" | "tool_uses">) {
  const parts = [
    usage.tokens === undefined ? undefined : `${compact(usage.tokens)} tokens`,
    usage.tool_uses === undefined ? undefined : `${usage.tool_uses} tool call${usage.tool_uses === 1 ? "" : "s"}`,
  ].filter((part): part is string => part !== undefined)
  return parts.length ? parts.join(", ") : undefined
}

/**
 * Summing the same five counters the stats command sums, so a task's usage line and the
 * session totals never disagree. Absent when the child recorded no assistant message at
 * all -- a task whose spend was never written down reports no number rather than a zero
 * the caller would read as free.
 */
export const collectUsage = Effect.fnUntraced(function* (sessions: Session.Interface, sessionID: SessionID) {
  const messages = yield* sessions
    .messages({ sessionID })
    .pipe(Effect.catchCause(() => Effect.succeed([] as SessionV1.WithParts[])))
  let tokens = 0
  let toolUses = 0
  let assistants = 0
  for (const message of messages) {
    if (message.info.role === "assistant") {
      assistants++
      const used = message.info.tokens
      tokens += used.input + used.output + used.reasoning + used.cache.read + used.cache.write
    }
    for (const part of message.parts) if (part.type === "tool") toolUses++
  }
  if (assistants === 0) return undefined
  return { tokens, tool_uses: toolUses }
})

export * as TaskUsage from "./task-usage"
