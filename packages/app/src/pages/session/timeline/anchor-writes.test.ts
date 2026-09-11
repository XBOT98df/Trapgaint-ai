import { Virtualizer } from "@tanstack/solid-virtual"
import { expect, test } from "bun:test"

/** Why `anchorTo` is not simply left on.
 *
 *  Core's preserve-the-reader's-place path is gated on `anchorTo === "end"`, and the timeline needs
 *  it while history is being prepended. It keys off `didEdgeKeysChange`, though, which a growing
 *  count satisfies, so leaving it on runs the path for appends too — every row the agent streams.
 *
 *  On an append the anchor row's `start` should not move, which would make the compensation a
 *  no-op. It does move, because `estimateSize` is not a constant: `rowSize.record` sharpens each
 *  row kind's estimate as rows are measured, so every unmeasured row's derived offset shifts, and
 *  core holds the anchor by writing `scrollOffset` back. Those writes are what the reader feels.
 *
 *  This drives core directly rather than the component: the claim is about the option, and a test
 *  that renders a timeline would prove it only for whatever rows it happened to build. */
const appendsWithDriftingEstimates = (anchorTo: "start" | "end", drift: boolean) => {
  const element = {
    scrollTop: 500,
    scrollLeft: 0,
    getBoundingClientRect: () => ({ width: 800, height: 600, top: 0, left: 0 }),
    addEventListener() {},
    removeEventListener() {},
    style: {},
  }
  let estimate = 80
  let writes = 0
  let count = 400
  const virtualizer = new Virtualizer<never, never>({
    count,
    getScrollElement: () => element as never,
    estimateSize: () => estimate,
    getItemKey: (index) => `row-${index}`,
    observeElementRect: (_instance, cb) => cb({ width: 800, height: 600 }),
    observeElementOffset: (_instance, cb) => cb(element.scrollTop, false),
    scrollToFn: (offset) => {
      writes += 1
      element.scrollTop = offset
    },
    measureElement: () => estimate,
    anchorTo,
    initialOffset: 500,
  })
  virtualizer._willUpdate()
  virtualizer.getVirtualItems()
  writes = 0
  for (let append = 0; append < 50; append += 1) {
    if (drift) estimate = 80 + (append % 7)
    count += 1
    virtualizer.setOptions({ ...virtualizer.options, count, estimateSize: () => estimate })
    virtualizer._willUpdate()
    virtualizer.getVirtualItems()
  }
  return writes
}

test('anchorTo "end" writes scrollTop on nearly every append once estimates drift', () => {
  expect(appendsWithDriftingEstimates("end", true)).toBeGreaterThan(40)
})

test('anchorTo "start" writes scrollTop on no append, drifting estimates or not', () => {
  expect(appendsWithDriftingEstimates("start", true)).toBe(0)
  expect(appendsWithDriftingEstimates("start", false)).toBe(0)
})

/** The reason the drift is load-bearing: with a fixed estimate the compensation is the no-op it
 *  looks like, so a test that held the estimate still would pass whatever `anchorTo` said. */
test("a fixed estimate hides the difference entirely", () => {
  expect(appendsWithDriftingEstimates("end", false)).toBe(0)
})
