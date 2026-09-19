import { expect, test } from "bun:test"
import { previewReveal, previewRevealKey, type PreviewRevealInput } from "./preview-reveal"

/**
 * The reveal rule as the effect uses it: a set that carries between calls, and each call
 * folding its own decision back into that set.
 */
const reader = (initial?: Partial<PreviewRevealInput>) => {
  const seen = new Set<string>()
  const state = { session: "ses_1", desktop: true, occupied: false, ...initial }
  return {
    state,
    /** One turn of the effect. Returns whether the window was opened. */
    sees: (origin: string | undefined) => {
      const decision = previewReveal({ ...state, origin, seen })
      if (decision.record) seen.add(decision.record)
      return decision.reveal
    },
    seen: () => [...seen],
  }
}

test("the first address a session prints opens the preview", () => {
  const view = reader()
  expect(view.sees("http://localhost:5173")).toBe(true)
  expect(view.seen()).toEqual([previewRevealKey("ses_1", "http://localhost:5173")])
})

test("the same address reprinted on every hot reload opens it once", () => {
  const view = reader()
  expect(view.sees("http://localhost:5173")).toBe(true)
  // A dev server logs its banner again on reload and on restart; the reader may well have
  // closed the window in between, and reopening it would be us overruling them.
  expect(view.sees("http://localhost:5173")).toBe(false)
  expect(view.sees("http://localhost:5173")).toBe(false)
})

test("a second, different server gets its own reveal", () => {
  const view = reader()
  expect(view.sees("http://localhost:5173")).toBe(true)
  // An API alongside the web app is a new place to look, not the same one again.
  expect(view.sees("http://localhost:3000")).toBe(true)
})

test("nothing is decided while the session has no server", () => {
  const view = reader()
  expect(view.sees(undefined)).toBe(false)
  expect(view.seen()).toEqual([])
})

test("a viewport too narrow to hold a window defers rather than spending the reveal", () => {
  const view = reader({ desktop: false })
  expect(view.sees("http://localhost:5173")).toBe(false)
  expect(view.seen()).toEqual([])

  view.state.desktop = true
  expect(view.sees("http://localhost:5173")).toBe(true)
})

test("a window the reader is already watching is not displaced", () => {
  // The rail holds one card at a time, so a reveal here would close their terminal.
  const view = reader({ occupied: true })
  expect(view.sees("http://localhost:5173")).toBe(false)
})

test("closing that window does not then spring the preview open in its place", () => {
  const view = reader({ occupied: true })
  expect(view.sees("http://localhost:5173")).toBe(false)

  /* The control for `record` on a declined reveal: the effect re-runs when the rail
     empties, and without that record the origin would still be unseen and would open
     here — taking the corner a beat after the reader cleared it. */
  expect(view.seen()).toEqual([previewRevealKey("ses_1", "http://localhost:5173")])
  view.state.occupied = false
  expect(view.sees("http://localhost:5173")).toBe(false)
})

test("each session gets its own reveal for the same address", () => {
  const view = reader()
  expect(view.sees("http://localhost:5173")).toBe(true)

  // Ports get reused across sessions; a different session is a different window to fill.
  view.state.session = "ses_2"
  expect(view.sees("http://localhost:5173")).toBe(true)
})
