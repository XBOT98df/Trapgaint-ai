import { describe, expect, test } from "bun:test"
import { readPartText, reasoningSummary } from "./message-part-text"

describe("readPartText", () => {
  test("returns empty string when accum is undefined and part text is undefined", () => {
    expect(readPartText(undefined, { id: "part_1" })).toBe("")
  })

  test("returns trimmed part text when accum is undefined", () => {
    expect(readPartText(undefined, { id: "part_1", text: "  hello  " })).toBe("hello")
  })

  test("prefers accum value over part text when accum has a hit", () => {
    expect(readPartText({ part_1: "  from accum  " }, { id: "part_1", text: "from part" })).toBe("from accum")
  })

  test("falls back to part text when accum misses", () => {
    expect(readPartText({ other_part: "ignored" }, { id: "part_1", text: "  from part  " })).toBe("from part")
  })

  test("returns empty string for whitespace-only text", () => {
    expect(readPartText(undefined, { id: "part_1", text: "   \n\t  " })).toBe("")
  })

  test("trims leading and trailing whitespace", () => {
    expect(readPartText(undefined, { id: "part_1", text: "\n  body  \n" })).toBe("body")
  })
})

describe("reasoningSummary", () => {
  test("waits for a complete opening heading during streaming", () => {
    for (const partial of ["*", "**", "**Inspecting", "**Inspecting*", "__Inspecting", "## Inspecting"]) {
      expect(reasoningSummary(partial, true)).toEqual({ body: "" })
    }
    expect(reasoningSummary("**Inspecting**", true)).toEqual({ heading: "Inspecting", body: "" })
    expect(reasoningSummary("## Inspecting\n", true)).toEqual({ heading: "Inspecting", body: "" })
    expect(reasoningSummary("## Inspecting", false)).toEqual({ heading: "Inspecting", body: "" })
  })

  test("extracts only the leading heading and keeps the rest of the Markdown", () => {
    const body = "Reading **two files**.\n\n## A later heading\n\n    indented code"
    expect(reasoningSummary("\r\n**Checking `chat_view.ts`**\r\n\r\n" + body, true)).toEqual({
      heading: "Checking chat_view.ts",
      body,
    })
    expect(reasoningSummary("__Checking__ Reading **two files**", true)).toEqual({
      heading: "Checking",
      body: "Reading **two files**",
    })
    expect(reasoningSummary("Initial prose.\n\n## A later heading", true)).toEqual({
      body: "Initial prose.\n\n## A later heading",
    })
  })

  test("reads older heading formats and preserves unheaded Markdown", () => {
    expect(reasoningSummary("Inspecting\n=========\n\nDetails", false)).toEqual({
      heading: "Inspecting",
      body: "Details",
    })
    expect(reasoningSummary("<h2>Inspecting</h2>\nDetails", false)).toEqual({ heading: "Inspecting", body: "Details" })
    expect(reasoningSummary("    # code", true)).toEqual({ body: "    # code" })
    expect(reasoningSummary("* A list item", true)).toEqual({ body: "* A list item" })
  })
})
