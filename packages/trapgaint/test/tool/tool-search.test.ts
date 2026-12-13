import { expect, test } from "bun:test"
import { search, type CatalogEntry } from "../../src/tool/tool-search"
import { toolCorrection } from "../../src/tool/tool-match"

const entries: CatalogEntry[] = [
  "read",
  "glob",
  "grep",
  "bash",
  "create_pdf",
  "write",
  "issues_createTicket",
  "set_alarm",
].map((name) => ({
  name,
  description: name === "issues_createTicket" ? "Open a ticket in Jira" : "",
  parameters: { type: "object" },
  source: name.startsWith("issues_") ? "mcp" : "builtin",
  deferred: name.startsWith("issues_"),
}))

test("descriptions of common operations find their callable tools", () => {
  for (const [query, name] of Object.entries({
    "run a terminal command": "bash",
    "search files by content": "grep",
    "find files by name": "glob",
    "export a document": "create_pdf",
    "wake-up clock": "set_alarm",
    "ticket, +jira": "issues_createTicket",
    create_pdf: "create_pdf",
  }))
    expect(search(entries, query, 1).map((entry) => entry.name)).toEqual([name])
})

test("explicit names, required terms and limits stay strict", () => {
  expect(search(entries, "select:CREATE_PDF,read", 1).map((entry) => entry.name)).toEqual(["read"])
  expect(search(entries, "select:read_file", 3)).toEqual([])
  expect(search(entries, "+account ticket", 3)).toEqual([])
  expect(search(entries, "unknownoperation", 3)).toEqual([])
})

test("repairs suggest only currently exposed names and distinguish malformed arguments", () => {
  expect(toolCorrection("run_shell", ["bash", "read"])).toContain("bash")
  expect(toolCorrection("read_file", ["write", "read"])).toContain("read")
  expect(toolCorrection("run_shell", ["tool_search", "read"])).toContain("tool_search")
  expect(toolCorrection("create_pdf", ["read"])).not.toContain("create_pdf")
  expect(toolCorrection("read", ["read"])).toContain("arguments")
})
