import type { SnapshotFileDiff } from "@trapgaint-ai/sdk/v2"
import type { PartGroup } from "@trapgaint-ai/session-ui/message-part"
import type { TurnActivity } from "@trapgaint-ai/session-ui/turn-activity"
import { Data, Equal } from "effect"

export type SummaryDiff = SnapshotFileDiff & { file: string }

/** What a row draws, so the frame can pick the gap above it: prose reads with the
 *  turn, a tool card stacks against the card before it. */
export type AssistantPartKind = "text" | "tool"

/** The turn's current activity, shared with the share view so both status lines
 *  name a running call the same way. */
export type ThinkingActivity = TurnActivity

export namespace TimelineRow {
  export class TurnGap extends Data.TaggedClass("TurnGap")<{
    userMessageID: string
  }> {}
  export class CommentStrip extends Data.TaggedClass("CommentStrip")<{
    userMessageID: string
  }> {}
  export class UserMessage extends Data.TaggedClass("UserMessage")<{
    userMessageID: string
    anchor: boolean
  }> {}
  export class TurnDivider extends Data.TaggedClass("TurnDivider")<{
    userMessageID: string
    label: "compaction" | "interrupted"
    /* A compaction that is still running, as opposed to one that has finished. Only ever true for
       `label: "compaction"`. It is a boolean and not the elapsed time on purpose: the key does not
       include it, so the row keeps its identity and diffs at most twice over the whole compaction,
       whereas a per-second value here would re-diff the row every tick. The clock lives in the
       renderer instead — see message-timeline.tsx's TurnDivider case. */
    pending: boolean
  }> {}
  export class AssistantPart extends Data.TaggedClass("AssistantPart")<{
    userMessageID: string
    group: PartGroup
    previousAssistantPart: boolean
    kind: AssistantPartKind
    previousKind?: AssistantPartKind
  }> {}
  export class Thinking extends Data.TaggedClass("Thinking")<{
    userMessageID: string
    reasoningHeading?: string
    activity: ThinkingActivity
  }> {}
  export class DiffSummary extends Data.TaggedClass("DiffSummary")<{
    userMessageID: string
    diffs: SummaryDiff[]
  }> {}
  export class Error extends Data.TaggedClass("Error")<{
    userMessageID: string
    text: string
  }> {}
  export class Retry extends Data.TaggedClass("Retry")<{
    userMessageID: string
  }> {}

  export type TimelineRow =
    | TurnGap
    | CommentStrip
    | UserMessage
    | TurnDivider
    | AssistantPart
    | Thinking
    | DiffSummary
    | Error
    | Retry

  /** The identity of an assistant part row, split out because the render paths that hold a
   *  row's payload without its tag still need to name the row they belong to. */
  export const assistantPartKey = (row: { userMessageID: string; group: { key: string } }) =>
    `assistant-part:${row.userMessageID}:${row.group.key}`

  export const key = (row: TimelineRow) => {
    switch (row._tag) {
      case "TurnGap":
        return `turn-gap:${row.userMessageID}`
      case "CommentStrip":
        return `comment-strip:${row.userMessageID}`
      case "UserMessage":
        return `user-message:${row.userMessageID}`
      case "TurnDivider":
        return `turn-divider:${row.userMessageID}:${row.label}`
      case "AssistantPart":
        return assistantPartKey(row)
      case "Thinking":
        return `thinking:${row.userMessageID}`
      case "DiffSummary":
        return `diff-summary:${row.userMessageID}`
      case "Error":
        return `error:${row.userMessageID}`
      case "Retry":
        return `retry:${row.userMessageID}`
    }
  }

  export function equals(a: TimelineRow, b: TimelineRow) {
    return Equal.equals(a, b)
  }
}
