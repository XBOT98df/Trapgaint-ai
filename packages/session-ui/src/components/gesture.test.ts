import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { GESTURES, isGesture } from "@trapgaint-ai/ui/context/gestures"

/* The registry, artwork, and CSS rules must agree so app-owned status visuals remain
   available. Model responses are explicitly forbidden from emitting gesture shortcodes. */

const dir = join(import.meta.dir, "..", "assets", "gestures")
const css = readFileSync(join(import.meta.dir, "gesture.css"), "utf8")
const prompt = readFileSync(
  join(import.meta.dir, "..", "..", "..", "trapgaint", "src", "session", "prompt", "unified.txt"),
  "utf8",
)

const files = readdirSync(dir)
  .filter((name) => name.endsWith(".svg"))
  .map((name) => name.slice(0, -".svg".length))
  .sort()

const rules = [...css.matchAll(/\[data-gesture="([^"]+)"\]/g)].map((match) => match[1]).sort()

describe("gestures", () => {
  test("every name in the registry has artwork", () => {
    expect(Object.keys(GESTURES).toSorted()).toEqual(files)
  })

  test("every name in the registry has a rule pointing at its own file", () => {
    expect(rules).toEqual(files)
    for (const name of files) expect(css).toContain(`url("../assets/gestures/${name}.svg")`)
  })

  test("every label reads as words a screen reader can say, not as a filename", () => {
    const unspoken = Object.entries(GESTURES)
      .filter(([name, label]) => label.trim().length < 3 || (name.includes("-") && label === name))
      .map(([name]) => name)
    expect(unspoken).toEqual([])
  })

  test("the system prompt does not teach models to emit gesture shortcodes", () => {
    const taught = [...prompt.matchAll(/:([a-z][a-z0-9-]*):/g)].map((match) => match[1])
    expect(taught).toEqual([])
  })

  test("isGesture asks the object, not its prototype", () => {
    expect(isGesture("thumbs-up")).toBe(true)
    expect(isGesture("constructor")).toBe(false)
    expect(isGesture("toString")).toBe(false)
    expect(isGesture("nope")).toBe(false)
  })
})
