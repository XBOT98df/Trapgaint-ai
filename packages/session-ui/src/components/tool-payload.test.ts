import { describe, expect, test } from "bun:test"
import { toolPayload, toolText } from "./tool-payload"

describe("toolPayload", () => {
  test("has nothing to say about a call with no arguments", () => {
    expect(toolPayload(undefined)).toBe("")
    expect(toolPayload({})).toBe("")
  })

  test("writes one line per scalar argument", () => {
    expect(toolPayload({ query: "solid signals", limit: 5, deep: false, cursor: null })).toBe(
      "query: solid signals\nlimit: 5\ndeep: false\ncursor: null",
    )
  })

  test("opens a multi-line string onto its own indented block", () => {
    expect(toolPayload({ patch: "- old\n+ new", path: "a.ts" })).toBe("patch:\n  - old\n  + new\npath: a.ts")
  })

  test("normalizes carriage returns inside a block", () => {
    expect(toolPayload({ body: "one\r\ntwo\rthree" })).toBe("body:\n  one\n  two\n  three")
  })

  test("keeps structured arguments as compact JSON", () => {
    expect(toolPayload({ filters: { lang: "en" }, ids: [1, 2] })).toBe('filters: {"lang":"en"}\nids: [1,2]')
  })

  test("skips arguments that were never sent", () => {
    expect(toolPayload({ a: undefined, b: 1 })).toBe("b: 1")
  })

  test("survives a value JSON cannot take", () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(toolPayload({ cyclic })).toBe("cyclic: [object Object]")
    expect(toolPayload({ big: 1n })).toBe("big: 1")
  })
})

describe("toolText", () => {
  test("prefers the first candidate that has text", () => {
    expect(toolText("", undefined, "from metadata")).toBe("from metadata")
    expect(toolText("from output", "from metadata")).toBe("from output")
    expect(toolText(undefined, 42, {})).toBe("")
  })

  test("strips escape codes and carriage returns", () => {
    expect(toolText("[32mok[0m\r\ndone")).toBe("ok\ndone")
  })

  test("ends on the last line of output", () => {
    expect(toolText("done\n\n\n")).toBe("done")
    expect(toolText("\n\nkept")).toBe("\n\nkept")
  })
})
