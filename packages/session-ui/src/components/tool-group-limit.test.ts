import { describe, expect, test } from "bun:test"
import type { Part, ToolPart } from "@trapgaint-ai/sdk/v2"
import {
  groupableTool,
  MAX_GROUPED_TOOLS,
  questionState,
  toolFailed,
  toolGroupActivity,
  toolGroupBreaks,
} from "./tool-group-limit"

const part = (tool: string, status = "completed", metadata?: Record<string, unknown>, error?: string) =>
  ({
    id: `part_${tool}_${Math.random().toString(36).slice(2)}`,
    type: "tool",
    tool,
    state: { status, input: {}, metadata, error },
  }) as unknown as ToolPart

const run = (count: number, tool = "read") => Array.from({ length: count }, () => part(tool))

const other = (type: string) => ({ id: `part_${type}`, type, text: "..." }) as unknown as Part

describe("toolGroupBreaks", () => {
  test("a run under the cap keeps taking calls", () => {
    expect(toolGroupBreaks([])).toBe(false)
    expect(toolGroupBreaks(run(1))).toBe(false)
    expect(toolGroupBreaks(run(MAX_GROUPED_TOOLS - 1))).toBe(false)
  })

  // Codex caps an exec cell at MAX_GROUPED_COMMANDS = 32 for the same reason: one
  // "Explored" over hundreds of hidden calls describes nothing.
  test("a full run stops taking calls", () => {
    expect(toolGroupBreaks(run(MAX_GROUPED_TOOLS))).toBe(true)
    expect(toolGroupBreaks(run(MAX_GROUPED_TOOLS + 5))).toBe(true)
  })

  // Splitting here left the failed call alone between two groups, and a run of
  // failures left one row each. The group holds them and forces itself open, so
  // the error is read in place.
  test("a run holding a failure goes on taking calls", () => {
    expect(toolGroupBreaks([part("read"), part("grep", "error")])).toBe(false)
    expect(toolGroupBreaks([part("bash", "error")])).toBe(false)
    expect(toolGroupBreaks(run(MAX_GROUPED_TOOLS - 1).concat(part("bash", "error")))).toBe(true)
  })

  test("pending and running calls are not failures", () => {
    expect(toolFailed(part("read", "running"))).toBe(false)
    expect(toolFailed(part("read", "error"))).toBe(true)
  })
})

describe("toolGroupActivity", () => {
  test("distinguishes queued calls from running ones and settles when the turn finishes", () => {
    const queued = part("read", "pending")
    expect(toolGroupActivity([queued], true)).toEqual({ status: "pending", pending: true })
    expect(toolGroupActivity([queued, part("grep", "running")])).toEqual({ status: "running", pending: true })
    expect(toolGroupActivity([part("read")], true)).toEqual({ status: "running", pending: true })
    expect(toolGroupActivity([part("read")])).toEqual({ status: "completed", pending: false })
  })

  test("keeps a failure visible while other calls finish", () => {
    const failed = part("shell", "error")
    expect(toolGroupActivity([failed, part("read", "running")])).toEqual({ status: "error", pending: true })
    expect(toolGroupActivity([failed, part("read")])).toEqual({ status: "error", pending: false })
  })
})

describe("questionState", () => {
  test("only the dock shows a question while waiting for an answer", () => {
    expect(questionState(part("question", "running"))).toBe("pending")
    expect(questionState(part("question", "completed", { pending: true, answers: [] }))).toBe("pending")
    expect(questionState(part("question", "completed", { pending: false, answers: [["Yes"]] }))).toBeUndefined()
    expect(questionState(part("read", "completed", { pending: true }))).toBeUndefined()
  })

  test("a dismissal is distinct from a tool failure in either question mode", () => {
    expect(questionState(part("question", "completed", { dismissed: true }))).toBe("dismissed")
    expect(questionState(part("question", "error", undefined, "The user dismissed this question"))).toBe("dismissed")
    expect(questionState(part("question", "error", undefined, "Connection lost"))).toBeUndefined()
  })
})

describe("groupableTool", () => {
  test("an ordinary call joins the run around it, whether or not it failed", () => {
    expect(groupableTool(part("read"))).toBe(true)
    expect(groupableTool(part("bash", "error"))).toBe(true)
    expect(groupableTool(part("some_mcp_tool"))).toBe(true)
  })

  test("a task keeps its own row for the transcript it opens, unless it has none", () => {
    expect(groupableTool(part("task"))).toBe(false)
    expect(groupableTool(part("task", "running"))).toBe(false)
    expect(groupableTool(part("task", "error"))).toBe(true)
  })

  test("a question is never folded into a summary, so it cannot go unanswered", () => {
    expect(groupableTool(part("question"))).toBe(false)
    expect(groupableTool(part("question", "error"))).toBe(false)
  })

  test.each(["create_pdf", "set_alarm", "download"])("%s keeps its own row for review and confirmation", (tool) => {
    expect(groupableTool(part(tool, "running"))).toBe(false)
    expect(groupableTool(part(tool, "completed"))).toBe(false)
  })

  test("a tool that is never rendered is never part of a run", () => {
    expect(groupableTool(part("todowrite"))).toBe(false)
    expect(groupableTool(part("todowrite", "error"))).toBe(false)
  })

  test("only tool calls group", () => {
    expect(groupableTool(other("text"))).toBe(false)
    expect(groupableTool(other("reasoning"))).toBe(false)
  })
})
