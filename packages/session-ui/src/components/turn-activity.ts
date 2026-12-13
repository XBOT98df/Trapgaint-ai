import type { Part } from "@trapgaint-ai/sdk/v2"
import type { UiI18n } from "@trapgaint-ai/ui/context/i18n"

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

/** An unrecognized running tool already has its name and status on its own row. */
export function turnActivity(parts: readonly Part[]): TurnActivity | undefined {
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
      return undefined
  }
}

/** Only the current assistant message can own a live preview or a progress label. */
export function turnProgress(
  parts: readonly Part[],
  showReasoning: boolean,
  completed: boolean,
): { activity?: TurnActivity; liveReasoningID?: string } {
  const latest = parts.findLast(
    (part) => part.type === "tool" || ((part.type === "text" || part.type === "reasoning") && !!part.text?.trim()),
  )
  if (latest?.type === "text") return {}
  if (latest?.type === "reasoning") {
    if (showReasoning && !completed && latest.time?.end === undefined) return { liveReasoningID: latest.id }
    return { activity: "thinking" }
  }
  return { activity: completed ? "thinking" : turnActivity(parts) }
}

export function turnActivityLabel(activity: TurnActivity, i18n: Pick<UiI18n, "t">) {
  return i18n.t(`ui.sessionTurn.status.${activity}`)
}
