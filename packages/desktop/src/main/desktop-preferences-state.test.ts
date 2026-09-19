import { describe, expect, test } from "bun:test"
import {
  createDisplaySleepBlocker,
  readDesktopPreferences,
  requireDesktopPreferencePatch,
} from "./desktop-preferences-state"

describe("desktop preference storage and IPC validation", () => {
  test("restores only supported boolean preferences from saved data", () => {
    expect(readDesktopPreferences({ launchAtLogin: true, alwaysOnTop: false, preventSleep: true })).toEqual({
      launchAtLogin: true,
      alwaysOnTop: false,
      preventSleep: true,
    })
    expect(readDesktopPreferences({ alwaysOnTop: "false", preventSleep: 1, unexpected: true })).toEqual({})
    expect(readDesktopPreferences(null)).toEqual({})
    expect(readDesktopPreferences([true])).toEqual({})
  })

  test("accepts partial updates while preserving false values", () => {
    expect(requireDesktopPreferencePatch({ alwaysOnTop: false })).toEqual({ alwaysOnTop: false })
    expect(requireDesktopPreferencePatch({})).toEqual({})
  })

  test("rejects malformed IPC updates rather than coercing or silently dropping entries", () => {
    for (const value of [
      null,
      [],
      "true",
      true,
      { alwaysOnTop: "true" },
      { preventSleep: 1 },
      { launchAtLoginSupported: true },
    ]) {
      expect(() => requireDesktopPreferencePatch(value)).toThrow("Invalid desktop preference patch")
    }
  })
})

describe("display sleep blocker lifecycle", () => {
  const setup = () => {
    const active = new Set<number>()
    const started: string[] = []
    const stopped: number[] = []
    const power = createDisplaySleepBlocker({
      start: (type) => {
        started.push(type)
        active.add(started.length)
        return started.length
      },
      stop: (id) => {
        stopped.push(id)
        active.delete(id)
      },
      isStarted: (id) => active.has(id),
    })
    return { power, active, started, stopped }
  }

  test("keeps only one native blocker active across repeated enable updates", () => {
    const state = setup()
    state.power.setEnabled(false)
    state.power.setEnabled(true)
    state.power.setEnabled(true)
    expect(state.started).toEqual(["prevent-display-sleep"])
    expect(state.active.size).toBe(1)
    state.power.setEnabled(false)
    state.power.setEnabled(false)
    expect(state.stopped).toEqual([1])
    expect(state.active.size).toBe(0)
  })

  test("releases the native blocker on quit and can enable again afterward", () => {
    const state = setup()
    state.power.setEnabled(true)
    state.power.stop()
    state.power.stop()
    expect(state.stopped).toEqual([1])
    expect(state.active.size).toBe(0)
    state.power.setEnabled(true)
    expect(state.active).toEqual(new Set([2]))
  })

  test("reacquires a blocker when the operating system stops the previous one", () => {
    const state = setup()
    state.power.setEnabled(true)
    state.active.clear()
    state.power.setEnabled(true)
    expect(state.started).toEqual(["prevent-display-sleep", "prevent-display-sleep"])
    state.power.stop()
    expect(state.stopped).toEqual([2])
  })
})
