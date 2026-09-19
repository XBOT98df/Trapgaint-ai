import { describe, expect, test } from "bun:test"
import type { ReasoningPart, TextPart, ToolPart } from "@trapgaint-ai/sdk/v2"
import { turnActivity } from "./turn-activity"
import { groupableTool, HIDDEN_TOOLS } from "./tool-group-limit"

describe("turnActivity", () => {
  test.each([
    "Tracing the checkout error",
    "Reading the authentication middleware",
    "Searching for login callers",
    "Planning the schema migration",
    "Updating the login form",
    "Checking the authentication tests",
    "Reviewing the migration changes",
  ])("shows the model's own activity: %s", (description) => {
    expect(turnActivity([tool("update_activity", description)])).toBe(description)
  })

  test("keeps the status through tools and reasoning until the model changes it", () => {
    const activity = tool("update_activity", "Tracing the checkout error")
    expect(turnActivity([activity, tool("read", undefined, "running")])).toBe("Tracing the checkout error")
    expect(turnActivity([activity, tool("read")])).toBe("Tracing the checkout error")
    expect(turnActivity([activity, tool("update_activity", "Checking the fix")])).toBe("Checking the fix")
  })

  test("uses transcript order when an earlier status finishes after a newer one", () => {
    const first = tool("update_activity", "Reading the config")
    if (first.state.status === "completed") first.state.time.end = 100
    expect(turnActivity([first, tool("update_activity", "Updating the config")])).toBe("Updating the config")
  })

  test("incomplete, invalid, and failed updates do not erase the latest valid status", () => {
    const first = tool("update_activity", "Checking the fix")
    for (const invalid of [undefined, " ", 42, {}]) {
      expect(turnActivity([first, tool("update_activity", invalid, "pending")])).toBe("Checking the fix")
    }
    expect(turnActivity([first, tool("update_activity", "Invalid update", "error")])).toBe("Checking the fix")
    expect(turnActivity([first, tool("update_activity", "Reading test output", "running")])).toBe("Reading test output")
  })

  test("uses a model-written description for older tools without inventing one", () => {
    expect(turnActivity([tool("bash", "Checking the login tests", "running")])).toBe("Checking the login tests")
    expect(turnActivity([tool("bash", "Checking the login tests")])).toBeUndefined()
    expect(turnActivity([tool("bash", undefined, "running")])).toBeUndefined()
    expect(turnActivity([tool("custom_mcp_tool", undefined, "running")])).toBeUndefined()
    expect(turnActivity([])).toBeUndefined()
  })

  test("normalizes whitespace, bounds labels, and preserves the user's language", () => {
    expect(turnActivity([tool("update_activity", "  Checking\n the\tlogin form  ")])).toBe("Checking the login form")
    expect(turnActivity([tool("update_activity", "Vérification de la connexion")])).toBe("Vérification de la connexion")
    expect(turnActivity([tool("update_activity", "a".repeat(200))])).toBe(`${"a".repeat(119)}…`)
  })

  test("never derives the status from reply text — only the model's explicit status counts", () => {
    // Reply prose is what the user already reads in the transcript. The status line
    // stays empty until the model authors one via update_activity (or a running
    // tool's own description), rather than echoing a slice of the reply.
    const reply = text("I'll build a vertical-scrolling driving game where you dodge oncoming traffic on a scrolling road.")
    expect(turnActivity([reply])).toBeUndefined()
    expect(turnActivity([reply, tool("read", undefined, "running")])).toBeUndefined()
    expect(turnActivity([reply, tool("write")])).toBeUndefined()
    expect(turnActivity([reply, tool("update_activity", "Building the driving game")])).toBe("Building the driving game")
    expect(turnActivity([reply, tool("read", "Reading the game loop", "running")])).toBe("Reading the game loop")
  })

  test("status calls stay out of visible tool groups", () => {
    expect(HIDDEN_TOOLS.has("update_activity")).toBe(true)
    expect(groupableTool(tool("update_activity", "Checking the fix"))).toBe(false)
  })

  test("falls back to the reasoning summary header, Codex-style", () => {
    // Leading **Header** is the model's label for the step it is on.
    expect(turnActivity([reasoning("**Tracing the checkout error**\n\nLet me look at the handler.")])).toBe(
      "Tracing the checkout error",
    )
    // No bold header: use the first non-empty line, not the whole block.
    expect(turnActivity([reasoning("Reading the auth middleware\nthen the callers")])).toBe(
      "Reading the auth middleware",
    )
    // Explicit update_activity still wins over the reasoning fallback.
    expect(turnActivity([reasoning("**Reading files**"), tool("update_activity", "Updating the login form")])).toBe(
      "Updating the login form",
    )
    // A running tool's own description still wins over the reasoning fallback.
    expect(turnActivity([reasoning("**Reading files**"), tool("bash", "Running the tests", "running")])).toBe(
      "Running the tests",
    )
    // Nothing usable in the latest reasoning block -> no status (indicator alone).
    expect(turnActivity([reasoning("   ")])).toBeUndefined()
  })
})

function text(value: string): TextPart {
  return { id: "part_text", sessionID: "session", messageID: "message", type: "text", text: value }
}

function reasoning(value: string): ReasoningPart {
  return {
    id: "part_reasoning",
    sessionID: "session",
    messageID: "message",
    type: "reasoning",
    text: value,
    time: { start: 0, end: 1 },
  }
}

function tool(name: string, description?: unknown, status: ToolPart["state"]["status"] = "completed"): ToolPart {
  const input = { description }
  const time = { start: 0, end: 1 }
  return {
    id: `part_${name}`,
    sessionID: "session",
    messageID: "message",
    type: "tool",
    callID: `call_${name}`,
    tool: name,
    state:
      status === "pending"
        ? { status, input, raw: "" }
        : status === "running"
          ? { status, input, title: name, time }
          : status === "error"
            ? { status, input, error: "Invalid input", time }
            : { status, input, title: name, output: "", metadata: {}, time },
  }
}
