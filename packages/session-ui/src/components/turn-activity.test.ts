import { describe, expect, test } from "bun:test"
import type { Part as PartType } from "@trapgaint-ai/sdk/v2"
import { turnActivity, turnProgress } from "./turn-activity"

describe("turnActivity", () => {
  test("names the last call to start, since that is the one the turn waits on", () => {
    expect(turnActivity([done("read"), running("bash")])).toBe("runningCommands")
    expect(turnActivity([running("bash"), running("grep")])).toBe("searchingCodebase")
  })

  test("a turn with nothing in flight is back to thinking", () => {
    expect(turnActivity([done("bash"), done("edit")])).toBe("thinking")
    expect(turnActivity([])).toBe("thinking")
  })

  test("both shells and the code sandbox read as running commands", () => {
    expect(turnActivity([running("unified_exec")])).toBe("runningCommands")
    expect(turnActivity([running("execute")])).toBe("runningCommands")
  })

  test("the new lookup tools read as gathering context", () => {
    expect(turnActivity([running("lsp")])).toBe("gatheringContext")
    expect(turnActivity([running("tool_search")])).toBe("gatheringContext")
    expect(turnActivity([running("context_remaining")])).toBe("gatheringContext")
  })

  test("a notebook cell edit reads as an edit", () => {
    expect(turnActivity([running("notebook_edit")])).toBe("makingEdits")
  })

  test("leaving plan mode reads as planning", () => {
    expect(turnActivity([running("plan_exit")])).toBe("planning")
  })

  test("a pending call counts as in flight, not just a running one", () => {
    expect(turnActivity([{ ...running("unified_exec"), state: { status: "pending" } } as PartType])).toBe(
      "runningCommands",
    )
  })

  test("lets an unrecognized running tool report its own status", () => {
    expect(turnActivity([running("some_mcp_tool")])).toBeUndefined()
  })
})

describe("turnProgress", () => {
  const reason = {
    id: "reason",
    sessionID: "session",
    messageID: "message",
    type: "reasoning",
    text: "**Checking files**",
    time: { start: 1000 },
  } satisfies PartType
  const answer = { ...reason, id: "answer", type: "text", text: "Done." } satisfies PartType

  test("hands off from waiting to the live summary, tool, next summary and answer", () => {
    expect(turnProgress([], true, false)).toEqual({ activity: "thinking" })
    expect(turnProgress([reason], true, false)).toEqual({ liveReasoningID: "reason" })
    expect(turnProgress([reason, running("read")], true, false)).toEqual({ activity: "gatheringContext" })
    const next = { ...reason, id: "next" }
    expect(turnProgress([reason, done("read"), next], true, false)).toEqual({ liveReasoningID: "next" })
    expect(turnProgress([reason, done("read"), next, answer], true, false)).toEqual({})
  })

  test("ends the live preview on either part or message completion", () => {
    expect(turnProgress([{ ...reason, time: { start: 1000, end: 3200 } }], true, false)).toEqual({
      activity: "thinking",
    })
    expect(turnProgress([reason], true, true)).toEqual({ activity: "thinking" })
  })

  test("keeps hidden reasoning generic and drops the status when an answer streams", () => {
    expect(turnProgress([reason], false, false)).toEqual({ activity: "thinking" })
    expect(turnProgress([reason, running("write")], false, false)).toEqual({ activity: "makingEdits" })
    expect(turnProgress([reason, answer], false, false)).toEqual({})
  })
})

function running(name: string): PartType {
  return {
    ...base(name),
    state: {
      status: "running",
      input: {},
      title: name,
      time: { start: 0 },
    },
  } as PartType
}

function done(name: string): PartType {
  return {
    ...base(name),
    state: {
      status: "completed",
      input: {},
      output: "",
      title: name,
      metadata: {},
      time: { start: 0, end: 1 },
    },
  } as PartType
}

function base(name: string) {
  return {
    id: `part_${name}`,
    sessionID: "session",
    messageID: "message",
    type: "tool" as const,
    callID: `call_${name}`,
    tool: name,
  }
}
