import { describe, expect, test } from "bun:test"
import { Meta } from "@/workflow/meta"

/** A minimal valid block, for scripts whose point is something other than `meta` itself. */
const HEAD = "export const meta = { name: 'demo', description: 'A demo workflow' }"

function accepted(source: string) {
  const result = Meta.parse(source)
  if (!result.ok) throw new Error(`expected this script to parse, but: ${result.message}`)
  return result
}

function refused(source: string) {
  const result = Meta.parse(source)
  if (result.ok) throw new Error("expected this script to be refused")
  return result.message
}

describe("workflow meta", () => {
  test("reads every field out of a pure literal", () => {
    const result = accepted(`export const meta = {
      name: 'review-diff',
      description: 'Review each changed file, then verify every finding',
      whenToUse: 'When a diff is worth more than one opinion',
      phases: [{ title: 'Review', detail: 'one agent per file' }, { title: 'Verify', model: 'fast' }],
    }
    return 1`)
    expect(result.meta).toEqual({
      name: "review-diff",
      description: "Review each changed file, then verify every finding",
      whenToUse: "When a diff is worth more than one opinion",
      phases: [{ title: "Review", detail: "one agent per file" }, { title: "Verify", model: "fast" }],
    })
  })

  test("blanks the export keyword without moving a single later character", () => {
    const source = `${HEAD}\nconst first = 1\nreturn first`
    const result = accepted(source)
    expect(result.code).not.toContain("export")
    expect(result.code).toHaveLength(source.length)
    expect(result.code.split("\n")).toHaveLength(3)
    expect(result.code.indexOf("return first")).toBe(source.indexOf("return first"))
    expect(result.code.startsWith("       const meta")).toBe(true)
  })

  test("blanks a re-export statement whole, and keeps the line count", () => {
    const source = `${HEAD}\nconst helper = 1\nexport { helper }\nreturn helper`
    const result = accepted(source)
    expect(result.code).not.toContain("export")
    expect(result.code).toHaveLength(source.length)
    expect(result.code.split("\n")).toHaveLength(4)
  })

  test("accepts a meta block the script does not export", () => {
    expect(accepted("const meta = { name: 'demo', description: 'x' }\nreturn 1").meta.name).toBe("demo")
  })

  test("accepts a meta block that is not the first statement", () => {
    const result = accepted(`const DIMENSIONS = ['security']\n${HEAD}\nreturn DIMENSIONS`)
    expect(result.meta.name).toBe("demo")
  })

  test("reads numbers, booleans, null and nesting, and ignores keys it does not know", () => {
    const result = accepted(
      "export const meta = { name: 'demo', description: 'x', extra: [1, -2, true, false, null, { deep: 'y' }] }",
    )
    expect(result.meta).toEqual({ name: "demo", description: "x" })
  })

  test("refuses an import, and names what is already in scope", () => {
    const message = refused(`import fs from 'fs'\n${HEAD}`)
    expect(message).toContain("cannot import anything")
    expect(message).toContain("agent, parallel, pipeline, phase, log, args, budget, workflow")
  })

  test("refuses a default export", () => {
    expect(refused(`${HEAD}\nexport default 1`)).toContain("no default export")
  })

  test("refuses a script with no meta block", () => {
    expect(refused("return 1")).toContain("must open with a pure-literal")
  })

  test("refuses anything the block would have to compute", () => {
    const computed = {
      "a variable reference": "const label = 'demo'\nexport const meta = { name: label, description: 'x' }",
      "an interpolated template": "export const meta = { name: `re${'view'}`, description: 'x' }",
      "a call": "export const meta = { name: 'demo'.trim(), description: 'x' }",
      "a spread": "const base = { name: 'demo' }\nexport const meta = { ...base, description: 'x' }",
      "a computed key": "const key = 'name'\nexport const meta = { [key]: 'demo', description: 'x' }",
      "a shorthand property": "const name = 'demo'\nexport const meta = { name, description: 'x' }",
      "a prototype key": "export const meta = { __proto__: 'x', name: 'demo', description: 'x' }",
    }
    for (const [what, source] of Object.entries(computed)) {
      expect(refused(source), what).toContain("pure-literal")
    }
  })

  test("requires a non-empty name and description", () => {
    expect(refused("export const meta = { name: '  ', description: 'x' }")).toContain("non-empty `name`")
    expect(refused("export const meta = { name: 'demo' }")).toContain("one-line `description`")
    expect(refused("export const meta = { name: 'demo', description: 42 }")).toContain("non-empty `name`")
  })

  test("trims the fields it reads", () => {
    expect(accepted("export const meta = { name: '  demo  ', description: '  x  ' }").meta).toEqual({
      name: "demo",
      description: "x",
    })
  })

  test("refuses phases that are not an array of titled literals", () => {
    expect(refused("export const meta = { name: 'd', description: 'x', phases: 'Review' }")).toContain(
      "must be an array",
    )
    expect(refused("export const meta = { name: 'd', description: 'x', phases: [{ detail: 'no title' }] }")).toContain(
      "must be an array",
    )
    expect(refused("export const meta = { name: 'd', description: 'x', phases: ['Review'] }")).toContain(
      "must be an array",
    )
  })

  test("drops an empty phases array rather than reporting one", () => {
    expect(accepted("export const meta = { name: 'd', description: 'x', phases: [] }").meta.phases).toBeUndefined()
  })
})
