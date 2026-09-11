import { describe, expect, test } from "bun:test"
import { createGroupOpenLatch } from "./context-tool-group-open"

describe("createGroupOpenLatch", () => {
  test("waits for the run to have calls before deciding", () => {
    const latch = createGroupOpenLatch()
    expect(latch(0, true)).toBeUndefined()
    expect(latch(2, true)).toBe(true)
  })

  test("waits for a default to exist before deciding", () => {
    const latch = createGroupOpenLatch()
    expect(latch(2, undefined)).toBeUndefined()
    expect(latch(2, false)).toBe(false)
  })

  test("holds the first answer when a later call flips the default open", () => {
    const latch = createGroupOpenLatch()
    expect(latch(2, false)).toBe(false)
    // a terminal joining a group of reads must not pop the stack open
    expect(latch(3, true)).toBe(false)
  })

  test("holds the first answer when a call settling flips the default shut", () => {
    const latch = createGroupOpenLatch()
    expect(latch(2, true)).toBe(true)
    // an edit settling into a deletion-only diff must not pop the stack shut
    expect(latch(2, false)).toBe(true)
    expect(latch(4, false)).toBe(true)
  })

  test("keeps each group's decision to itself", () => {
    const first = createGroupOpenLatch()
    const second = createGroupOpenLatch()
    expect(first(1, true)).toBe(true)
    expect(second(1, false)).toBe(false)
    expect(first(1, false)).toBe(true)
  })
})
