import { describe, expect, test } from "bun:test"
import type { Part, ToolPart } from "@trapgaint-ai/sdk/v2"
import { groupableTool, MAX_GROUPED_TOOLS, toolFailed, toolGroupBreaks } from "./tool-group-limit"

const part = (tool: string, status = "completed") =>
  ({
    id: `part_${tool}_${Math.random().toString(36).slice(2)}`,
    type: "tool",
    tool,
    state: { status, input: {} },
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

  test("a tool that is never rendered is never part of a run", () => {
    expect(groupableTool(part("todowrite"))).toBe(false)
    expect(groupableTool(part("todowrite", "error"))).toBe(false)
  })

  test("only tool calls group", () => {
    expect(groupableTool(other("text"))).toBe(false)
    expect(groupableTool(other("reasoning"))).toBe(false)
  })
})
