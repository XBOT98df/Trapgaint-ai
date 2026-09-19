import type { Part, ToolPart } from "@trapgaint-ai/sdk/v2"

/** How many calls one summary row is allowed to speak for. Codex caps its exec
 *  cells at the same number: past it a heading stops being a summary and starts
 *  being a lid, and "Explored" over two hundred hidden calls tells the reader
 *  nothing about what the turn actually did. */
export const MAX_GROUPED_TOOLS = 32

/** Not rendered anywhere, so never part of a run either. */
export const HIDDEN_TOOLS = new Set(["todowrite", "update_activity"])

/** Addressed to the reader instead of reporting to them. Folding a question into
 *  a summary row is how it goes unanswered. */
const UNGROUPED_TOOLS = new Set(["question"])

/** Kept on its own row for what opening it shows — a subagent's whole transcript.
 *  A call that failed has none of that to show, only its error, so it rejoins the
 *  run it interrupted rather than taking a row of its own to say so. */
const UNGROUPED_UNLESS_FAILED = new Set(["task"])

export function toolFailed(part: ToolPart) {
  return part.state.status === "error"
}

/** Whether a part belongs to the run around it rather than to a row of its own. */
export function groupableTool(part: Part): part is ToolPart {
  if (part.type !== "tool") return false
  if (HIDDEN_TOOLS.has(part.tool) || UNGROUPED_TOOLS.has(part.tool)) return false
  if (UNGROUPED_UNLESS_FAILED.has(part.tool)) return toolFailed(part)
  return true
}

/** Whether the next call has to start its own group instead of joining `group`.
 *
 *  This is codex's rule (exec_cell/model.rs): it refuses a call into a cell once
 *  the cell holds MAX_GROUPED_COMMANDS. Codex only enforces it on a finished cell,
 *  so a streaming one stays whole. We enforce it always: groups here are rederived
 *  from the part list on every update, and a boundary that appeared only once the
 *  run ended would resplit the rows and change their keys under the reader.
 *
 *  Codex also ends a cell at the first non-zero exit, and this used to as well. It
 *  does not any more: a run that split at its failure left the failed call sitting
 *  alone between two groups, and a run of them left one row each. The group holds
 *  its failures now, and holds itself open while it has one, so the error is read
 *  in place instead of being announced by a boundary. */
export function toolGroupBreaks(group: readonly ToolPart[]) {
  return group.length >= MAX_GROUPED_TOOLS
}
