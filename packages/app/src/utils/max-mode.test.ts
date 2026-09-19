import { describe, expect, test } from "bun:test"
import { maxModeEnabled, setMaxModeEnabled } from "./max-mode"

describe("max mode", () => {
  test("reads and writes the persisted toggle", () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    }

    expect(maxModeEnabled(storage)).toBe(false)
    setMaxModeEnabled(true, storage)
    expect(maxModeEnabled(storage)).toBe(true)
  })
})
