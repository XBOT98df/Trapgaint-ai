import { beforeEach, describe, expect, test } from "bun:test"
import {
  clearTerminalScroll,
  readTerminalScroll,
  TERMINAL_SCROLL_LIMIT,
  terminalAtBottom,
  terminalFollowTop,
  writeTerminalScroll,
} from "./terminal-scroll"

const view = (scrollTop: number, clientHeight = 240, scrollHeight = 1000) => ({
  scrollTop,
  clientHeight,
  scrollHeight,
})

describe("terminal scroll", () => {
  beforeEach(() => clearTerminalScroll())

  test("counts the last few pixels as the bottom", () => {
    expect(terminalAtBottom(view(760))).toBe(true)
    expect(terminalAtBottom(view(753))).toBe(true)
    expect(terminalAtBottom(view(700))).toBe(false)
  })

  test("opens a running command at its newest line and a finished one at the top", () => {
    expect(readTerminalScroll("part_1", true)).toEqual({ top: Number.POSITIVE_INFINITY, follow: true })
    expect(readTerminalScroll("part_1", false)).toEqual({ top: 0, follow: false })
  })

  test("remembers where a card was left so a rebuild resumes there", () => {
    writeTerminalScroll("part_1", { top: 420, follow: false })
    expect(readTerminalScroll("part_1", true)).toEqual({ top: 420, follow: false })
    expect(readTerminalScroll("part_2", true).top).toBe(Number.POSITIVE_INFINITY)
  })

  test("ignores a card with no id", () => {
    writeTerminalScroll(undefined, { top: 420, follow: false })
    expect(readTerminalScroll(undefined, false)).toEqual({ top: 0, follow: false })
  })

  test("pins new output to the bottom only while following", () => {
    expect(terminalFollowTop(view(0), false)).toBeUndefined()
    expect(terminalFollowTop(view(0), true)).toBe(760)
    // already there: nothing to do, so no scroll event either
    expect(terminalFollowTop(view(760), true)).toBeUndefined()
    // output shorter than the window
    expect(terminalFollowTop(view(0, 240, 100), true)).toBeUndefined()
  })

  test("forgets the oldest cards once the log is full", () => {
    for (let index = 0; index <= TERMINAL_SCROLL_LIMIT; index++)
      writeTerminalScroll(`part_${index}`, { top: index, follow: false })
    expect(readTerminalScroll("part_0", false)).toEqual({ top: 0, follow: false })
    expect(readTerminalScroll("part_1", false).top).toBe(1)
    expect(readTerminalScroll(`part_${TERMINAL_SCROLL_LIMIT}`, false).top).toBe(TERMINAL_SCROLL_LIMIT)
  })
})
