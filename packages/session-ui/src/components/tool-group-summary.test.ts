import { describe, expect, test } from "bun:test"
import type { ToolPart } from "@trapgaint-ai/sdk/v2"
import { useI18n } from "@trapgaint-ai/ui/context/i18n"
import { completedToolEditChanges, toolGroupSummary } from "./tool-group-summary"

const i18n = useI18n()

const part = (tool: string, state: Record<string, unknown> = {}) =>
  ({
    id: `part_${tool}_${Math.random().toString(36).slice(2)}`,
    type: "tool",
    tool,
    state: { status: "completed", input: {}, ...state },
  }) as unknown as ToolPart

const edited = (file: string, additions: number, deletions: number) =>
  part("edit", {
    input: { filePath: file },
    metadata: { filediff: { file, additions, deletions } },
  })

test("mobile review only links completed edits with a recorded change", () => {
  const delta = { additions: 1, deletions: 1 }
  const metadata = { filediff: { file: "notes.md", patch: "@@ -1 +1 @@\n-before\n+after", ...delta } }
  expect(completedToolEditChanges(part("edit", { metadata }))).toEqual([delta])
  expect(completedToolEditChanges(part("edit", { status: "error", metadata }))).toEqual([])
  expect(completedToolEditChanges(part("read", { metadata }))).toEqual([])
  expect(completedToolEditChanges(edited("notes.md", 1, 1))).toEqual([])
  expect(
    completedToolEditChanges(
      part("edit", {
        metadata: { filediff: { file: "notes.md", before: "before", after: "after", ...delta } },
      }),
    ),
  ).toEqual([delta])
  expect(
    completedToolEditChanges(
      part("apply_patch", {
        metadata: { files: [{ filePath: "notes.md", type: "update", patch: metadata.filediff.patch, ...delta }] },
      }),
    ),
  ).toEqual([delta])
})

const heading = (parts: ToolPart[], active = false) => {
  const summary = toolGroupSummary(parts, i18n, active)
  return [summary.verb, summary.target].filter(Boolean).join(" ")
}

describe("toolGroupSummary", () => {
  test("mixed actions stay in order and count distinct files", () => {
    const read = part("read", { input: { filePath: "src/app.ts" } })
    expect(heading([read, part("grep"), read])).toBe("Read a file, searched code")
    expect(heading([read, part("read", { input: { filePath: "test/app.ts" } }), part("grep")])).toBe(
      "Read 2 files, searched code",
    )
    expect(heading([part("list"), part("glob"), read])).toBe("Listed a directory, searched for files, read a file")
  })

  test("an in-flight group names the running step ahead of queued steps", () => {
    const read = part("read", { status: "pending", input: { filePath: "src/app.ts" } })
    const search = part("grep", { status: "running", input: { pattern: "checkout" } })
    expect(heading([part("list"), search, read], true)).toBe("Searching checkout")
    expect(heading([part("list"), read], true)).toBe("Reading app.ts")
    expect(heading([part("list"), part("grep")], true)).toBe("Listed a directory, searched code")
  })

  test("a failed step is visible and contributes no changes", () => {
    const failure = part("edit", { status: "error", metadata: { filediff: { additions: 6 } } })
    expect(heading([failure, failure])).toBe("2 failed")
    const summary = toolGroupSummary([part("read"), failure], i18n)
    expect(summary.verb).toBe("Read a file (1 failed)")
    expect(summary.changes).toEqual([])
  })

  test("one file read and edited is named once, and a mixed run keeps all changes", () => {
    const parts = [part("read", { input: { filePath: "checkout.ts" } }), edited("checkout.ts", 21, 7)]
    expect(heading(parts)).toBe("Read and edited checkout.ts")
    expect(heading([part("bash"), ...parts])).toBe("Ran a command, read a file, edited a file")
    expect(toolGroupSummary(parts, i18n).changes).toEqual([{ additions: 21, deletions: 7 }])
  })

  test("an edit's absolute diff and relative input name one file", () => {
    expect(
      heading([
        part("edit", {
          input: { filePath: "note.txt" },
          metadata: { filediff: { file: "/workspace/note.txt", additions: 1, deletions: 1 } },
        }),
      ]),
    ).toBe("Edited note.txt")
  })

  test("edits and new files have separate counts and combined changes", () => {
    const parts = [
      edited("src/a.ts", 3, 1),
      part("write", { input: { filePath: "src/b.ts" }, metadata: { filediff: { file: "src/b.ts", additions: 9 } } }),
    ]
    expect(heading(parts)).toBe("Edited a file, created a file")
    expect(toolGroupSummary(parts, i18n).changes).toEqual([
      { additions: 3, deletions: 1 },
      { additions: 9, deletions: 0 },
    ])
  })

  test("a run of writes says so on its own", () => {
    expect(
      heading([part("write", { input: { filePath: "a.ts" } }), part("write", { input: { filePath: "b.ts" } })]),
    ).toBe("Created 2 files")
  })

  test("writes over existing files count as edits", () => {
    const update = part("write", { input: { filePath: "a.ts" }, metadata: { exists: true } })
    expect(heading([update, edited("b.ts", 1, 1)])).toBe("Edited 2 files")
  })

  test("a command is named when alone and counted in mixed groups", () => {
    const command = part("bash", { input: { command: "bun test" } })
    expect(heading([command])).toBe("Ran bun test")
    expect(heading([command, command, part("read")])).toBe("Ran 2 commands, read a file")
    expect(heading([part("bash", { input: { command: "TOKEN=abcdefgh1234 bun test" } })])).toBe(
      "Ran TOKEN=[REDACTED] bun test",
    )
  })

  test("a heading takes one line of a command, however the model wrote it", () => {
    expect(heading([part("bash", { input: { command: "cd packages/ui\n  bun test\n" } })])).toBe(
      "Ran cd packages/ui bun test",
    )
    expect(heading([part("bash", { input: { command: "echo " + "x".repeat(300) } })])).toBe(
      `Ran echo ${"x".repeat(114)}…`,
    )
  })

  test("a lone call of any other kind names what it was pointed at too", () => {
    expect(heading([part("grep", { input: { pattern: "shimmer", path: "packages/ui/src" } })])).toBe(
      "Searched shimmer in ui/src",
    )
    expect(heading([part("lsp", { input: { operation: "symbol", query: "toolGroupSummary" } })])).toBe(
      "Searched symbol toolGroupSummary",
    )
    expect(heading([part("list", { input: { path: "packages/session-ui/src" } })])).toBe("Listed session-ui/src")
    expect(heading([part("webfetch", { input: { url: "https://effect.website" } })])).toBe(
      "Fetched https://effect.website",
    )
    expect(heading([part("task", { input: { description: "Inspect the tool runtime" } })])).toBe(
      "Delegated Inspect the tool runtime",
    )
    expect(heading([part("some_mcp_tool")])).toBe("Used some_mcp_tool")
  })

  test("a verb that already names its object takes nothing after it", () => {
    expect(heading([part("websearch", { input: { query: "effect schema" } })])).toBe("Searched the web")
  })

  test("a call that named a file is still headed by the file", () => {
    expect(heading([part("lsp", { input: { operation: "definition", filePath: "tool/lsp.ts" } })])).toBe(
      "Searched lsp.ts",
    )
  })

  test("a lone call that named nothing still names the kind of thing, like Claude Code", () => {
    // A command still streaming its text, and a whitespace-only command, name the
    // object rather than standing as a bare "Ran".
    expect(heading([part("bash")])).toBe("Ran a command")
    expect(heading([part("bash", { input: { command: "   " } })])).toBe("Ran a command")
    // The generic object is per verb.
    expect(heading([part("grep")])).toBe("Searched code")
    expect(heading([part("webfetch")])).toBe("Fetched a page")
    // A verb that already names its object keeps none.
    expect(heading([part("websearch")])).toBe("Searched the web")
    expect(heading([part("websearch"), part("websearch")])).toBe("Searched the web 2 times")
  })

  test("a run of one kind keeps counting in its own words", () => {
    expect(heading([part("grep"), part("glob")])).toBe("Searched code, searched for files")
    expect(
      heading([part("read", { input: { filePath: "a.ts" } }), part("read", { input: { filePath: "b.ts" } })]),
    ).toBe("Read 2 files")
    expect(heading([part("task"), part("task")])).toBe("Delegated 2 tasks")
    expect(heading([part("webfetch"), part("webfetch")])).toBe("Fetched 2 pages")
  })

  test("plugin calls follow known actions", () => {
    expect(heading([part("some_mcp_tool"), part("read", { input: { filePath: "a.ts" } })])).toBe(
      "Read a file, used a tool",
    )
    expect(heading([part("some_mcp_tool"), part("other_mcp_tool")])).toBe("Used 2 tools")
  })

  test("a closed run of reads over one file lists the slices it took", () => {
    const slice = (start: number, end: number) =>
      part("read", {
        input: { filePath: "src/processor.ts", offset: start, limit: end - start + 1 },
        metadata: { display: { type: "file", lineStart: start, lineEnd: end, totalLines: 900 } },
      })
    expect(heading([slice(120, 279), slice(278, 517)])).toBe("Read processor.ts (120–279, 278–517)")
  })

  test("reads of the whole file leave the heading as the filename", () => {
    const whole = part("read", {
      input: { filePath: "src/processor.ts" },
      metadata: { display: { type: "file", lineStart: 1, lineEnd: 40, totalLines: 40 } },
    })
    expect(heading([whole, whole])).toBe("Read processor.ts")
  })
})
