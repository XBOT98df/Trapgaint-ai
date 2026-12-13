import { describe, expect, test } from "bun:test"
import { backButtonAction, dismissOnBack, registerBackDismiss } from "./back-button"

describe("backButtonAction", () => {
  test("leaves the app from the home route", () => {
    expect(backButtonAction("/")).toBe("exit")
    expect(backButtonAction("")).toBe("exit")
    expect(backButtonAction("/?tab=1")).toBe("exit")
    expect(backButtonAction("/new-session?draftId=42")).toBe("exit")
  })

  test("steps back through the memory history everywhere else", () => {
    expect(backButtonAction("/session/abc")).toBe("back")
    expect(backButtonAction("/settings#providers")).toBe("back")
  })
})

describe("registerBackDismiss", () => {
  test("a press nobody claims is left to mean navigation", () => {
    expect(dismissOnBack()).toBe(false)
    const dispose = registerBackDismiss(() => false)
    expect(dismissOnBack()).toBe(false)
    dispose()
  })

  test("offers the press newest first and stops at the one that takes it", () => {
    const seen: Array<string> = []
    const first = registerBackDismiss(() => {
      seen.push("first")
      return true
    })
    const second = registerBackDismiss(() => {
      seen.push("second")
      return true
    })
    expect(dismissOnBack()).toBe(true)
    expect(seen).toEqual(["second"])
    second()
    expect(dismissOnBack()).toBe(true)
    expect(seen).toEqual(["second", "first"])
    first()
  })

  test("passes the press down to a handler with nothing to close", () => {
    const seen: Array<string> = []
    const under = registerBackDismiss(() => {
      seen.push("under")
      return true
    })
    const over = registerBackDismiss(() => {
      seen.push("over")
      return false
    })
    expect(dismissOnBack()).toBe(true)
    expect(seen).toEqual(["over", "under"])
    over()
    under()
  })

  test("a disposed handler stops being offered anything", () => {
    let presses = 0
    const dispose = registerBackDismiss(() => {
      presses++
      return true
    })
    dispose()
    dispose()
    expect(dismissOnBack()).toBe(false)
    expect(presses).toBe(0)
  })
})
