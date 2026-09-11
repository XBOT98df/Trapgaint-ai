import { expect, test } from "bun:test"
import { createRowSizeEstimator, rowSizeBucket } from "./row-size-estimate"

const SEED = 60

test("an unmeasured bucket is worth the seed until something is measured", () => {
  const estimator = createRowSizeEstimator(SEED)
  expect(estimator.estimate("UserMessage")).toBe(SEED)
})

test("a bucket's estimate is the mean of what it has measured", () => {
  const estimator = createRowSizeEstimator(SEED)
  estimator.record("UserMessage", 100)
  estimator.record("UserMessage", 300)
  expect(estimator.estimate("UserMessage")).toBe(200)
  expect(estimator.samples("UserMessage")).toBe(2)
})

test("the running mean does not drift from the arithmetic mean over many samples", () => {
  const estimator = createRowSizeEstimator(SEED)
  const sizes = [120, 340, 55, 900, 210, 78, 460, 130]
  for (const size of sizes) estimator.record("AssistantPart:text", size)
  const expected = sizes.reduce((a, b) => a + b, 0) / sizes.length
  expect(estimator.estimate("AssistantPart:text")).toBeCloseTo(expected, 6)
})

test("a bucket nothing has measured borrows the all-rows mean, not the seed", () => {
  const estimator = createRowSizeEstimator(SEED)
  // A transcript that opens with a wall of tool output: the first text row should not be
  // guessed at 60px just because no text row has been measured yet.
  estimator.record("AssistantPart:tool", 800)
  estimator.record("AssistantPart:tool", 1200)
  expect(estimator.estimate("AssistantPart:text")).toBe(1000)
})

test("one giant row cannot drag a bucket's estimate up by its full height", () => {
  const estimator = createRowSizeEstimator(SEED)
  estimator.record("AssistantPart:tool", 200)
  // An expanded diff tens of thousands of pixels tall is recorded at the ceiling, so unseen
  // rows of its kind do not each claim a screenful they almost certainly do not need.
  estimator.record("AssistantPart:tool", 50_000)
  expect(estimator.estimate("AssistantPart:tool")).toBe((200 + 2_000) / 2)
})

test("a collapsed or mid-layout zero-height sample is not learned from", () => {
  const estimator = createRowSizeEstimator(SEED)
  estimator.record("Thinking", 240)
  estimator.record("Thinking", 0)
  expect(estimator.estimate("Thinking")).toBe(240)
  expect(estimator.samples("Thinking")).toBe(1)
})

test("the bucket keys a row by tag, and by kind where one tag draws two shapes", () => {
  expect(rowSizeBucket({ _tag: "UserMessage" })).toBe("UserMessage")
  expect(rowSizeBucket({ _tag: "AssistantPart", kind: "text" })).toBe("AssistantPart:text")
  expect(rowSizeBucket({ _tag: "AssistantPart", kind: "tool" })).toBe("AssistantPart:tool")
})

/**
 * The positive control: the estimate is only worth having if it shrinks the gap between a
 * long transcript's guessed height and its real height — that gap is what the scrollbar and
 * every offset above the viewport are wrong by, and what the reader feels as the jump. This
 * builds a transcript whose rows are much taller than the seed, measures the prefix the
 * reader has scrolled past, and compares the total-height error of the flat seed against the
 * calibrated estimate for the rows still unseen.
 */
test("calibrating from measured rows collapses the unseen-height error", () => {
  const ROWS = 1_000
  const REAL = 420 // every row is far taller than the 60px seed
  const MEASURED = 200 // the reader has scrolled past this many

  const flat = createRowSizeEstimator(SEED)
  const calibrated = createRowSizeEstimator(SEED)

  for (let i = 0; i < MEASURED; i++) {
    // Only the calibrated estimator is told what the measured rows turned out to be.
    calibrated.record("AssistantPart:text", REAL)
  }

  const unseen = ROWS - MEASURED
  const realUnseenHeight = unseen * REAL
  const flatError = Math.abs(unseen * flat.estimate("AssistantPart:text") - realUnseenHeight)
  const calibratedError = Math.abs(unseen * calibrated.estimate("AssistantPart:text") - realUnseenHeight)

  // The flat seed is off by hundreds of pixels per unseen row; the calibrated estimate is
  // exact here because the measured rows share the unseen rows' height.
  expect(flatError).toBe(unseen * (REAL - SEED))
  expect(calibratedError).toBe(0)
  expect(calibratedError).toBeLessThan(flatError / 100)
})
