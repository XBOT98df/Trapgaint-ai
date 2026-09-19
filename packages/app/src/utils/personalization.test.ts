import { describe, expect, test } from "bun:test"
import { defaultPersonalization, personalizationContext } from "./personalization"

describe("personalization context", () => {
  test("does not send disabled, missing, or empty preferences", () => {
    expect(personalizationContext(undefined)).toBe("")
    expect(personalizationContext({ ...defaultPersonalization, nickname: "Private name" })).toBe("")
    expect(personalizationContext({ enabled: true, nickname: "  " })).toBe("")
  })
  test("includes profile, instructions, tone, and detail without overriding the current request", () => {
    const result = personalizationContext({
      ...defaultPersonalization,
      enabled: true,
      nickname: "  Anika  ",
      occupation: "Developer",
      about: "Learning Rust",
      style: "pragmatic",
      detail: "concise",
      instructions: "Use metric units.\nExplain tradeoffs.",
    })
    expect(result).toContain("Preferred name: Anika")
    expect(result).toContain("Occupation: Developer")
    expect(result).toContain("About the user: Learning Rust")
    expect(result).toContain("Be direct, practical")
    expect(result).toContain("Keep responses concise")
    expect(result).toContain("Use metric units.\nExplain tradeoffs.")
    expect(result).toContain("current request takes precedence")
  })
})
