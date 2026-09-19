import { describe, expect, test } from "bun:test"
import { BlockAnchorReplacer, LineTrimmedReplacer, replace } from "../../src/tool/edit"
import { Patch } from "../../src/patch"

describe("tool.edit replace", () => {
  test("does not block-anchor a two-line oldString that only looks three-line from its trailing newline", () => {
    // "foo\nbar\n" splits to ["foo", "bar", ""] — three elements, two real lines.
    // Anchoring on those leaves no middle line to verify, so the middle line of
    // the file would be swallowed by the match.
    expect([...BlockAnchorReplacer("foo\nDANGER()\nbar\n", "foo\nbar\n")]).toEqual([])
    expect(() => replace("foo\nDANGER()\nbar\n", "foo\nbar\n", "foo\nbaz\n")).toThrow(/Could not find oldString/)
  })

  test("still block-anchors a genuine three-line oldString ending in a newline", () => {
    expect(replace("start\nmiddle-x\nend\n", "start\nmiddle\nend\n", "start\nmiddle-y\nend\n")).toBe(
      "start\nmiddle-y\nend\n",
    )
  })

  test("does not insert a blank line when a line-trimmed match ends at a newline", () => {
    expect(replace("  foo  \nbaz\n", "foo\n", "bar\n")).toBe("bar\nbaz\n")
  })

  test("refuses an oldString that matches two lines differing only in indentation", () => {
    const content = "if (a) {\n  doWork()\n}\nif (b) {\n    doWork()\n}\n"
    // Both calls match once whitespace is trimmed. Picking either one is a
    // guess, and the deeper-indented one would also be re-indented.
    expect([...LineTrimmedReplacer(content, "  doWork()")]).toEqual(["  doWork()", "    doWork()"])
    expect(() => replace(content, "  doWork()", "  doMore()")).toThrow(/multiple matches/)
  })
})

describe("patch.deriveNewContentsFromChunks", () => {
  test("inserts a pure addition at its @@ context, not at end of file", () => {
    expect(
      Patch.deriveNewContentsFromChunks(
        "f.txt",
        [{ change_context: "alpha", old_lines: [], new_lines: ["beta"] }],
        "alpha\nomega\nzeta\n",
      ).content,
    ).toBe("alpha\nbeta\nomega\nzeta\n")
  })

  test("appends a pure addition with no context at end of file", () => {
    expect(
      Patch.deriveNewContentsFromChunks("f.txt", [{ old_lines: [], new_lines: ["beta"] }], "alpha\nomega\n").content,
    ).toBe("alpha\nomega\nbeta\n")
  })
})
