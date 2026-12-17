import { describe, expect, test } from "bun:test"
import { compactSessionTitle } from "@trapgaint-ai/core/util/session-title"

describe("compact session titles", () => {
  test("keeps short names and the exact boundary", () => {
    expect(compactSessionTitle("General chat")).toBe("General chat")
    expect(compactSessionTitle("a".repeat(28))).toBe("a".repeat(28))
  })

  test("keeps the site without a URL path or tracking query", () => {
    expect(compactSessionTitle("API testing at https://www.example.com/v1?source=test")).toBe(
      "API testing at example.com",
    )
    expect(compactSessionTitle("Test https://[bad")).toBe("Test https://[bad")
  })

  test("ends a long name at a word boundary", () => {
    expect(compactSessionTitle("Fix spacing in the sidebar and compact the header")).toBe("Fix spacing in the sidebar…")
  })

  test("keeps whole graphemes in long names without spaces", () => {
    expect(compactSessionTitle("🧑‍💻".repeat(29))).toBe("🧑‍💻".repeat(27) + "…")
    expect(compactSessionTitle("界".repeat(29))).toBe("界".repeat(27) + "…")
  })
})
