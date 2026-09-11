import type { Part } from "@trapgaint-ai/sdk/v2"
import { createSignal, onCleanup } from "solid-js"

/** What a turn is busy with right now. The status line at the foot of an
 *  in-flight turn wears it, so a run of calls reads as "Running commands"
 *  rather than a permanent "Thinking". */
export type TurnActivity =
  | "thinking"
  | "gatheringContext"
  | "searchingCodebase"
  | "searchingWeb"
  | "makingEdits"
  | "runningCommands"
  | "delegating"
  | "planning"

/** The last call to start is the one the turn is waiting on, so that is the one
 *  the status names. A turn with nothing in flight is back to thinking. */
export function turnActivity(parts: readonly Part[]): TurnActivity {
  const running = parts.findLast(
    (part) => part.type === "tool" && (part.state.status === "pending" || part.state.status === "running"),
  )
  if (running?.type !== "tool") return "thinking"
  switch (running.tool) {
    case "bash":
    case "shell":
    case "unified_exec":
    case "execute":
      return "runningCommands"
    case "read":
    case "loaded":
    case "list":
    case "lsp":
    case "tool_search":
    case "context_remaining":
      return "gatheringContext"
    case "glob":
    case "grep":
      return "searchingCodebase"
    case "websearch":
    case "webfetch":
      return "searchingWeb"
    case "edit":
    case "multiedit":
    case "patch":
    case "apply_patch":
    case "write":
    case "notebook_edit":
      return "makingEdits"
    case "task":
      return "delegating"
    case "todowrite":
    case "todoread":
    case "plan_exit":
      return "planning"
    default:
      return "thinking"
  }
}

/** How many wordings the idle status rotates through. Kept here so the two
 *  status lines that render it agree on the range. */
export const IDLE_PHRASES = 6

/** The idle status changes its wording while it waits, so a long stretch with no
 *  call in flight does not read as a frozen line. It rotates on its own slow
 *  clock -- the shimmer keeps sweeping across whatever word is up. */
export function createIdlePhrase(count = IDLE_PHRASES, every = 5000) {
  const [index, setIndex] = createSignal(Math.floor(Math.random() * count))
  const timer = setInterval(() => setIndex((current) => (current + 1) % count), every)
  onCleanup(() => clearInterval(timer))
  return index
}
