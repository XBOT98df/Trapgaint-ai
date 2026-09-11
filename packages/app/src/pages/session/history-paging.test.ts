import { expect, test } from "bun:test"
import {
  createHistoryBurst,
  historyBurstDecayMs,
  historyBurstLimit,
  historyTopThreshold,
  isNearHistoryTop,
  leftHistoryTop,
  shouldContinueHistory,
  shouldRequestHistory,
} from "./history-paging"

/** A reader parked in history, `scrollTop` pixels from the top of the transcript. */
const parked = (scrollTop: number) => ({ userScrolled: true, scrollTop })
/** A reader following the live bottom of the transcript. */
const following = { userScrolled: false, scrollTop: 4000 }
const idle = { requesting: false, loading: false }

test("pages when the reader comes within the threshold of the top", () => {
  expect(isNearHistoryTop(parked(10))).toBe(true)
  expect(shouldRequestHistory({ ...parked(10), ...idle, burst: 0 })).toBe(true)
})

test("does not page for a reader who is following the bottom", () => {
  expect(isNearHistoryTop(following)).toBe(false)
  expect(shouldRequestHistory({ ...following, ...idle, burst: 0 })).toBe(false)
})

test("does not page before there is a scroller to read", () => {
  const position = { userScrolled: true, scrollTop: undefined }
  expect(isNearHistoryTop(position)).toBe(false)
  // Nor does a missing scroller count as having left the zone, which would hand out a burst.
  expect(leftHistoryTop(position)).toBe(false)
})

test("does not stack a second request on one already in flight", () => {
  expect(shouldRequestHistory({ ...parked(10), requesting: true, loading: false, burst: 0 })).toBe(false)
  expect(shouldRequestHistory({ ...parked(10), requesting: false, loading: true, burst: 0 })).toBe(false)
})

/** The runaway: every page lands without moving the reader out of the trigger zone, so the
 *  position that asks for the next page is the same one the last page produced. Unbounded, this
 *  walks the transcript back to its first message — several seconds of a blank viewport, and the
 *  reader loses the place they were scrolling to. */
test("stops automatic paging once a burst has been spent without the reader moving", () => {
  const burst = createHistoryBurst()
  const stuck = parked(10)
  let served = 0
  for (let attempt = 0; attempt < 50; attempt += 1) {
    burst.observe("s1", stuck)
    if (!shouldRequestHistory({ ...stuck, ...idle, burst: burst.count("s1") })) continue
    burst.serve("s1")
    served += 1
  }
  expect(served).toBe(historyBurstLimit)
})

test("a page that carries the reader clear of the top earns the next burst", () => {
  const burst = createHistoryBurst()
  let served = 0
  for (let page = 0; page < 20; page += 1) {
    // What a correctly anchored prepend does: the rows arrive above the reader, so their
    // distance from the top grows by the height of what was inserted.
    const position = parked(page % 2 === 0 ? 10 : historyTopThreshold + 500)
    burst.observe("s1", position)
    if (!shouldRequestHistory({ ...position, ...idle, burst: burst.count("s1") })) continue
    burst.serve("s1")
    served += 1
  }
  expect(served).toBe(10)
})

test("switching sessions does not inherit a spent budget", () => {
  const burst = createHistoryBurst()
  for (let page = 0; page < historyBurstLimit; page += 1) burst.serve("s1")
  expect(shouldRequestHistory({ ...parked(10), ...idle, burst: burst.count("s1") })).toBe(false)
  expect(shouldRequestHistory({ ...parked(10), ...idle, burst: burst.count("s2") })).toBe(true)
})

test("stops continuing when the server has nothing older, or the page was empty", () => {
  const at = { ...parked(10), burst: 0 }
  expect(shouldContinueHistory({ ...at, grew: true, more: true })).toBe(true)
  expect(shouldContinueHistory({ ...at, grew: true, more: false })).toBe(false)
  expect(shouldContinueHistory({ ...at, grew: false, more: true })).toBe(false)
})

test("stops continuing once the reader is clear of the top, or the burst is spent", () => {
  expect(shouldContinueHistory({ ...parked(historyTopThreshold + 1), burst: 0, grew: true, more: true })).toBe(false)
  expect(shouldContinueHistory({ ...parked(10), burst: historyBurstLimit, grew: true, more: true })).toBe(false)
})

/** The wall: a reader whose transcript keeps them inside the trigger zone can never satisfy
 *  `leftHistoryTop`, so a budget that only refills on leaving the zone never refills. Scrolling up
 *  stops loading history for the rest of the session — the failure the decay exists to prevent. */
test("a reader who cannot leave the top zone still gets history, once the burst has gone stale", () => {
  let clock = 0
  const burst = createHistoryBurst(() => clock)
  const stuck = parked(10)
  let served = 0
  // Twenty seconds of sitting inside the zone, one scroll event every 100ms.
  for (let tick = 0; tick < 200; tick += 1) {
    clock += 100
    burst.observe("s1", stuck)
    if (!shouldRequestHistory({ ...stuck, ...idle, burst: burst.count("s1") })) continue
    burst.serve("s1")
    served += 1
  }
  // Neither the runaway's "every page in one frame" nor the wall: a burst per decay window.
  expect(served).toBeGreaterThan(historyBurstLimit)
  expect(served).toBeLessThanOrEqual(historyBurstLimit * Math.ceil(20_000 / historyBurstDecayMs))
})

test("the decay does not hand out a second burst inside one runaway", () => {
  const burst = createHistoryBurst(() => 0)
  const stuck = parked(10)
  let served = 0
  for (let attempt = 0; attempt < 50; attempt += 1) {
    burst.observe("s1", stuck)
    if (!shouldRequestHistory({ ...stuck, ...idle, burst: burst.count("s1") })) continue
    burst.serve("s1")
    served += 1
  }
  expect(served).toBe(historyBurstLimit)
})
