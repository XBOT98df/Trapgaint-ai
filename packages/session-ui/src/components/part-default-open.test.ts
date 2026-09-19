import { describe, expect, test } from "bun:test"
import type { Part as PartType } from "@trapgaint-ai/sdk/v2"
import { partDefaultOpen } from "./part-default-open"

describe("partDefaultOpen", () => {
  test("keeps edited files expanded when enabled", () => {
    expect(partDefaultOpen(tool("edit", { filediff: { additions: 1, deletions: 1 } }), false, true)).toBe(true)
  })

  test("collapses deletion-only edits when enabled", () => {
    expect(partDefaultOpen(tool("edit", { filediff: { additions: 0, deletions: 1_200 } }), false, true)).toBe(false)
  })

  test("collapses patches containing only deleted files when enabled", () => {
    expect(
      partDefaultOpen(
        tool("apply_patch", {
          files: [
            { filePath: "one.ts", type: "delete" },
            { filePath: "two.ts", type: "delete" },
          ],
        }),
        false,
        true,
      ),
    ).toBe(false)
  })

  test("keeps mixed patches expanded when enabled", () => {
    expect(
      partDefaultOpen(
        tool("apply_patch", {
          files: [
            { filePath: "one.ts", type: "delete" },
            { filePath: "two.ts", type: "update" },
          ],
        }),
        false,
        true,
      ),
    ).toBe(true)
  })

  test("preserves shell defaults", () => {
    expect(partDefaultOpen(tool("shell", {}), true, false)).toBe(true)
  })

  test("treats a unified_exec session as the terminal it is", () => {
    expect(partDefaultOpen(tool("unified_exec", {}), true, false)).toBe(true)
    expect(partDefaultOpen(tool("unified_exec", {}), false, true)).toBe(false)
  })

  test("treats a notebook cell edit as the file edit it is", () => {
    expect(partDefaultOpen(tool("notebook_edit", { filediff: { additions: 3, deletions: 1 } }), false, true)).toBe(true)
    expect(partDefaultOpen(tool("notebook_edit", { filediff: { additions: 0, deletions: 9 } }), false, true)).toBe(false)
    expect(partDefaultOpen(tool("notebook_edit", { filediff: { additions: 3, deletions: 1 } }), true, false)).toBe(false)
  })

  test("leaves the new read-only rows to their own preference", () => {
    expect(partDefaultOpen(tool("context_remaining", {}), true, true)).toBeUndefined()
    expect(partDefaultOpen(tool("tool_search", {}), true, true)).toBeUndefined()
    expect(partDefaultOpen(tool("sleep", {}), true, true)).toBeUndefined()
  })
})

function tool(name: string, metadata: Record<string, unknown>): PartType {
  return {
    id: `part_${name}`,
    sessionID: "session",
    messageID: "message",
    type: "tool",
    callID: `call_${name}`,
    tool: name,
    state: {
      status: "completed",
      input: {},
      output: "",
      title: name,
      metadata,
      time: { start: 0, end: 1 },
    },
  }
}
