import { describe, expect, test } from "bun:test"
import { toolActivity, toolDisplayMetadata, webSearchProviderLabel } from "../../src/util/tool-display"

describe("toolActivity", () => {
  test("names the thing each tool is acting on", () => {
    expect(toolActivity({ tool: "read", input: { filePath: "src/tool.ts" } })).toBe("Reading src/tool.ts")
    expect(toolActivity({ tool: "write", input: { filePath: "README.md" } })).toBe("Writing README.md")
    expect(toolActivity({ tool: "edit", input: { filePath: "src/a.ts" } })).toBe("Editing src/a.ts")
    expect(toolActivity({ tool: "grep", input: { pattern: "TODO" } })).toBe("Searching for TODO")
    expect(toolActivity({ tool: "glob", input: { pattern: "**/*.ts" } })).toBe("Finding **/*.ts")
    expect(toolActivity({ tool: "webfetch", input: { url: "example.com" } })).toBe("Fetching example.com")
    expect(toolActivity({ tool: "websearch", input: { query: "effect schema" } })).toBe("Searching for effect schema")
    expect(toolActivity({ tool: "task", input: { description: "Inspect the tool runtime" } })).toBe(
      "Inspect the tool runtime",
    )
    expect(toolActivity({ tool: "lsp", input: { operation: "hover", filePath: "src/a.ts" } })).toBe(
      "Running hover on src/a.ts",
    )
    expect(toolActivity({ tool: "memory", input: { action: "write", name: "sandbox" } })).toBe("Writing memory sandbox")
    expect(toolActivity({ tool: "memory", input: { action: "list", name: "ignored" } })).toBe("Listing memories")
  })

  test("prefers the model's summary over the raw command", () => {
    expect(toolActivity({ tool: "bash", input: { command: "bun test", description: "Running the test suite" } })).toBe(
      "Running the test suite",
    )
    expect(toolActivity({ tool: "bash", input: { command: "bun test" } })).toBe("Running bun test")
    expect(toolActivity({ tool: "unified_exec", input: { sessionID: "1", close: true } })).toBe("Closing the session")
  })

  test("falls back to a verb-only phrase while the input is still arriving", () => {
    expect(toolActivity({ tool: "read" })).toBe("Reading file")
    expect(toolActivity({ tool: "read", input: {} })).toBe("Reading file")
    expect(toolActivity({ tool: "bash", input: { command: "" } })).toBe("Running command")
    expect(toolActivity({ tool: "glob", input: { pattern: 42 } })).toBe("Finding files")
    expect(toolActivity({ tool: "websearch", input: {} })).toBe("Searching the web")
    expect(toolActivity({ tool: "task", input: {} })).toBe("Running task")
    expect(toolActivity({ tool: "skill", input: {} })).toBe("Loading skill")
  })

  test("keeps a label to one short line", () => {
    expect(toolActivity({ tool: "bash", input: { command: "echo one\n  echo two" } })).toBe("Running echo one echo two")
    expect(toolActivity({ tool: "grep", input: { pattern: "x".repeat(200) } })).toBe(`Searching for ${"x".repeat(59)}…`)
  })

  test("formats paths with the caller's formatter", () => {
    expect(
      toolActivity({ tool: "read", input: { filePath: "/repo/src/a.ts" }, path: (v) => v.replace("/repo/", "") }),
    ).toBe("Reading src/a.ts")
  })

  test("has no label for tools it does not know", () => {
    expect(toolActivity({ tool: "some_mcp_tool", input: { a: 1 } })).toBeUndefined()
    expect(toolActivity({ tool: "", input: {} })).toBeUndefined()
  })
})

describe("webSearchProviderLabel", () => {
  test("labels known providers", () => {
    expect(webSearchProviderLabel("parallel")).toBe("Parallel Web Search")
    expect(webSearchProviderLabel("exa")).toBe("Exa Web Search")
  })

  for (const [name, provider] of [
    ["undefined", undefined],
    ["null", null],
    ["an object", {}],
    ["an array", []],
    ["a number", 1],
    ["an unexpected string", "other"],
  ] as const) {
    test(`uses the generic label for ${name}`, () => {
      expect(webSearchProviderLabel(provider)).toBe("Web Search")
    })
  }
})

describe("toolDisplayMetadata", () => {
  test("returns structured metadata for non-pending states", () => {
    const structured = { provider: "parallel", numResults: 3 }

    expect(toolDisplayMetadata({ status: "running", structured })).toBe(structured)
    expect(toolDisplayMetadata({ status: "completed", structured })).toBe(structured)
    expect(toolDisplayMetadata({ status: "error", structured })).toBe(structured)
  })

  test("does not expose pending or malformed metadata", () => {
    expect(toolDisplayMetadata({ status: "pending", structured: { provider: "exa" } })).toEqual({})
    expect(toolDisplayMetadata({ status: "completed" })).toEqual({})
    expect(toolDisplayMetadata({ status: "completed", structured: null })).toEqual({})
    expect(toolDisplayMetadata({ status: "completed", structured: [] })).toEqual({})
    expect(toolDisplayMetadata(undefined)).toEqual({})
  })
})
