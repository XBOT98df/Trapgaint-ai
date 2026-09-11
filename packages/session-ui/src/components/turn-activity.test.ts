import { describe, expect, test } from "bun:test"
import type { Part as PartType } from "@trapgaint-ai/sdk/v2"
import { turnActivity } from "./turn-activity"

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

  test("a tool it has no wording for falls back to thinking", () => {
    expect(turnActivity([running("some_mcp_tool")])).toBe("thinking")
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
