import { describe, expect, test } from "bun:test"
import { hasCustomAgent, resolveAgent, showWorkbenchAgentPicker } from "./local-agent"

describe("hasCustomAgent", () => {
  test("detects explicitly custom agents", () => {
    expect(hasCustomAgent([{ native: true }, { native: false }])).toBe(true)
  })

  test("ignores built-in and unclassified agents", () => {
    expect(hasCustomAgent([{ native: true }, {}])).toBe(false)
  })
})

describe("workbench agent picker", () => {
  test("keeps an exit from Plan and custom agents when the picker is disabled", () => {
    expect(showWorkbenchAgentPicker(false, "plan")).toBe(true)
    expect(showWorkbenchAgentPicker(false, "custom")).toBe(true)
  })

  test("honors the picker preference again in Build", () => {
    expect(showWorkbenchAgentPicker(false, "build")).toBe(false)
    expect(showWorkbenchAgentPicker(true, "build")).toBe(true)
    expect(showWorkbenchAgentPicker(false, "")).toBe(false)
  })
})

describe("resolveAgent", () => {
  const agents = [{ name: "plan" }, { name: "build" }, { name: "custom" }]

  test("uses the requested available agent", () => {
    expect(resolveAgent(agents, "custom")?.name).toBe("custom")
  })

  test("defaults to build", () => {
    expect(resolveAgent(agents)?.name).toBe("build")
    expect(resolveAgent(agents, "missing")?.name).toBe("build")
  })

  test("uses the first agent when build is unavailable", () => {
    expect(resolveAgent([{ name: "custom" }], "missing")?.name).toBe("custom")
  })
})
