import type { Part } from "@trapgaint-ai/sdk/v2"

/** User-facing activity authored by the model, scoped to one user turn. */
export type TurnActivity = string | undefined

// The status beside the activity indicator is the model's own summary of what it
// is doing, never the app's. In priority order it comes from an explicit
// update_activity call, a model-written running-tool description, or — Codex-style
// — the header of the model's current reasoning summary. It is deliberately NOT
// derived from the model's reply text: a truncated slice of the reply just
// duplicates what the user is already reading in the transcript.
export function turnActivity(parts: readonly Part[]): TurnActivity {
  // A completed status call remains current while the actual work runs. Select
  // by transcript order, not completion time: parallel calls can finish late.
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index]
    if (part.type !== "tool" || part.tool !== "update_activity" || part.state.status === "error") continue
    const label = activityText(part.state.input?.description)
    if (label) return label
  }

  // Older sessions can still supply a model-written tool description. Never
  // derive a label from a tool name, command, filename, or tool result.
  const running = parts.findLast(
    (part) => part.type === "tool" && (part.state.status === "pending" || part.state.status === "running"),
  )
  const description = running?.type === "tool" ? activityText(running.state.input?.description) : undefined
  if (description) return description

  // Codex-style fallback: use the model's own reasoning summary as the "next
  // move". Reasoning summaries lead with a short "**Header**" line — the model's
  // label for the step it is on — so surface that (or the first line when there
  // is no bold header). This is the model's reasoning, not its reply prose, so it
  // doesn't duplicate what the user already reads in the transcript.
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index]
    if (part.type !== "reasoning") continue
    const header = reasoningHeader(part.text)
    if (header) return activityText(header)
    // Stop at the latest reasoning block even if it has no usable header yet,
    // rather than reaching back into an earlier, now-stale one.
    break
  }

  // No model-authored status for this turn: show the indicator alone rather than
  // echoing a slice of the reply as the status.
  return undefined
}

// Pulls the leading step label out of a reasoning summary, mirroring how Codex
// reads the bold header off each summary block. Prefers a leading "**Header**";
// otherwise falls back to the first non-empty line.
function reasoningHeader(text: string): string | undefined {
  if (typeof text !== "string") return undefined
  const trimmed = text.trim()
  if (!trimmed) return undefined
  const bold = trimmed.match(/^\*\*([^*]+?)\*\*/)
  if (bold?.[1]?.trim()) return bold[1].trim()
  const firstLine = trimmed.split(/\r?\n/, 1)[0]?.trim()
  return firstLine || undefined
}

function activityText(value: unknown) {
  if (typeof value !== "string") return undefined
  const text = value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!text) return undefined
  if (text.length <= 120) return text
  return `${Array.from(text).slice(0, 119).join("").trimEnd()}…`
}
