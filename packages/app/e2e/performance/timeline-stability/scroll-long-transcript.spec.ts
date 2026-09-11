import { expect, test } from "@playwright/test"
import {
  defineVisualRegions,
  reportVisualStability,
  startVisualProbe,
  stopVisualProbe,
  visualPlan,
} from "../../utils/visual-stability"
import {
  assistantMessage,
  partDelta,
  partUpdated,
  setupTimeline,
  shell,
  textPart,
  userMessage,
  type TimelineMessage,
} from "./fixture"

// The existing scroll specs top out at history(80) of near-uniform text rows, so the virtualiser
// measures almost every row at roughly the height it guessed. The bug the user keeps reporting is
// length-dependent: in a long, height-varied transcript most rows above the fold are unmeasured,
// their estimates are far from the real heights (a 24px turn gap vs a 40-line shell block), and any
// count change while the agent streams runs core's preserve-place path over those wrong offsets.
// These helpers build exactly that — hundreds of rows mixing short text, tall text and shell output.

const LINE = "Existing session content keeps the virtual timeline realistic. "

function tall(id: string, paragraphs: number) {
  return textPart(id, `Tall ${id}. ${LINE.repeat(paragraphs)}`)
}

function heterogeneousHistory(turns: number): TimelineMessage[] {
  return Array.from({ length: turns }, (_, index) => {
    const key = String(index).padStart(4, "0")
    const userID = `msg_h${key}_user`
    const assistantID = `msg_h${key}_assistant`
    const created = 1690000000000 + index * 10_000
    // Cycle the row shape so adjacent rows differ wildly in height: short line, tall block, shell.
    const shape = index % 3
    const parts =
      shape === 0
        ? [textPart(`prt_h${key}_text`, `Short reply ${index}.`)]
        : shape === 1
          ? [tall(`prt_h${key}_text`, 12)]
          : [
              textPart(`prt_h${key}_lead`, `Ran a command for turn ${index}.`),
              shell(`prt_h${key}_shell`, "completed", lines(24), `run step ${index}`),
            ]
    return [
      userMessage([{ id: `prt_h${key}_user`, type: "text", text: `Turn ${index}: keep going.` }], {
        id: userID,
        created,
      }),
      assistantMessage(parts, { id: assistantID, parentID: userID, created: created + 1_000 }),
    ]
  }).flat()
}

function lines(count: number) {
  return Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n")
}

const scroller = ".scroll-view__viewport"

// Wheel the reader up by `steps` chunks. The synthetic WheelEvent is what the auto-scroll hook
// listens for to open its "the reader is driving" window; the scrollTop write is what actually
// moves a headless viewport (a dispatched WheelEvent does not scroll on its own).
async function wheelUp(root: import("@playwright/test").Locator, steps: number, chunk = 320) {
  for (let index = 0; index < steps; index++) {
    await root.evaluate((element, chunk) => {
      element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -chunk }))
      element.scrollTop -= chunk
    }, chunk)
    await root.page().waitForTimeout(90)
  }
}

// Wheel the reader DOWN by `steps` chunks — the mirror of wheelUp for the top-to-bottom descent the
// user reports as still broken. Same dispatch-then-write shape: the WheelEvent keeps the auto-scroll
// hook in "reader is driving" mode, the scrollTop write is what actually moves a headless viewport.
async function wheelDown(root: import("@playwright/test").Locator, steps: number, chunk = 320) {
  for (let index = 0; index < steps; index++) {
    await root.evaluate((element, chunk) => {
      element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: chunk }))
      element.scrollTop += chunk
    }, chunk)
    await root.page().waitForTimeout(90)
  }
}

// A per-frame sampler for the DESCENT: while the reader only ever wheels DOWN, scrollTop should only
// ever grow (our writes) or hold. Any frame where scrollTop DROPS relative to the previous sample is
// content yanking the reader back UP — the virtualiser resolving an unmeasured row to a height far
// from its (pinned) estimate and correcting the offset out from under the descending reader. We do
// not cause any upward write during the watched window, so a negative delta is unambiguously a yank.
// Kept to a single scrollTop read per frame (no getBoundingClientRect / row layout) so the sampler
// itself does not perturb the virtualiser and mask the very jump it is trying to catch.
async function installDescentWatch(root: import("@playwright/test").Locator) {
  await root.evaluate((element) => {
    const state = {
      frames: 0,
      backwardJumps: 0,
      maxBackward: 0,
      totalBackward: 0,
      worst: "",
      last: Math.round(element.scrollTop),
    }
    let running = true
    const tick = () => {
      if (!running) return
      const top = Math.round(element.scrollTop)
      state.frames += 1
      const delta = top - state.last
      if (delta < 0) {
        const backward = -delta
        state.totalBackward += backward
        if (backward > state.maxBackward) {
          state.maxBackward = backward
          state.worst = JSON.stringify({ from: state.last, to: top, drop: backward })
        }
        if (backward > 8) state.backwardJumps += 1 // ignore sub-8px settle noise; count real yanks
      }
      state.last = top
      requestAnimationFrame(tick)
    }
    ;(window as unknown as { __descentWatch: typeof state }).__descentWatch = state
    ;(window as unknown as { __stopDescentWatch: () => void }).__stopDescentWatch = () => {
      running = false
    }
    requestAnimationFrame(tick)
  })
}

async function readDescentWatch(root: import("@playwright/test").Locator) {
  return root.evaluate(() => {
    const w = window as unknown as {
      __descentWatch: {
        frames: number
        backwardJumps: number
        maxBackward: number
        totalBackward: number
        worst: string
      }
      __stopDescentWatch?: () => void
    }
    w.__stopDescentWatch?.()
    return w.__descentWatch
  })
}

// A per-frame sampler that watches for the "black screen" the user reports: the viewport scrolled
// to a valid offset (there is content above and below) yet the virtualiser rendered no rows. The
// blank is a layout-timing race, so the hot path must not itself force layout — reading
// scrollHeight/getBoundingClientRect every frame perturbs the virtualiser enough to mask it. So the
// per-frame work is a single querySelectorAll count (no reflow); only once a frame is already blank
// do we pay for the layout reads (scrollHeight/clientHeight/scrollTop) that confirm the viewport was
// genuinely scrollable — content above and below — when it rendered zero rows, i.e. a real blank
// rather than an empty-but-short transcript.
async function installBlankWatch(root: import("@playwright/test").Locator) {
  await root.evaluate((element) => {
    const state = {
      frames: 0,
      blankFrames: 0,
      minRows: Number.POSITIVE_INFINITY,
      maxRows: 0,
      firstRowAt: -1,
      lastBlankAt: -1,
      start: performance.now(),
      worst: "",
      firstBlank: null as unknown,
    }
    let running = true
    const tick = () => {
      if (!running) return
      const rows = element.querySelectorAll("[data-timeline-key]").length // query only — no reflow
      state.frames += 1
      state.minRows = Math.min(state.minRows, rows)
      state.maxRows = Math.max(state.maxRows, rows)
      const t = Math.round(performance.now() - state.start)
      if (rows > 0 && state.firstRowAt < 0) state.firstRowAt = t
      if (rows === 0) {
        // Only now do we pay for the layout reads that attribute a blank frame.
        const scrollHeight = Math.round(element.scrollHeight)
        const viewportH = Math.round(element.clientHeight)
        if (scrollHeight - viewportH > 4) {
          const shot = { t, rows, viewportH, scrollHeight, scrollTop: Math.round(element.scrollTop) }
          state.blankFrames += 1
          state.lastBlankAt = t
          if (!state.firstBlank) state.firstBlank = shot
          state.worst = JSON.stringify(shot)
        }
      }
      requestAnimationFrame(tick)
    }
    ;(window as unknown as { __blankWatch: typeof state; __stopBlankWatch: () => void }).__blankWatch = state
    ;(window as unknown as { __stopBlankWatch: () => void }).__stopBlankWatch = () => {
      running = false
    }
    requestAnimationFrame(tick)
  })
}

async function readBlankWatch(root: import("@playwright/test").Locator) {
  return root.evaluate(() => {
    const w = window as unknown as {
      __blankWatch: {
        frames: number
        blankFrames: number
        minRows: number
        maxRows: number
        firstRowAt: number
        lastBlankAt: number
        worst: string
        firstBlank: unknown
      }
      __stopBlankWatch?: () => void
    }
    w.__stopBlankWatch?.()
    return w.__blankWatch
  })
}

test("scrolling up a long transcript while the agent streams never blanks the viewport", async ({ page }) => {
  const streamID = "prt_1001_timeline_tail_text"
  const tailShellID = "prt_1001_timeline_tail_shell"
  const timeline = await setupTimeline(page, {
    messages: [
      ...heterogeneousHistory(96),
      userMessage(),
      assistantMessage([textPart(streamID, "Working on it. ")], { completed: false }),
    ],
    settings: { shellToolPartsExpanded: true },
    cpuRate: 4,
    reducedMotion: true,
  })
  const root = page.locator(scroller, { has: page.locator("[data-timeline-row]") })
  await expect(root).toBeVisible()
  await installBlankWatch(root)
  // Wheel up in steps while the agent streams new output at the bottom — the reported worst case.
  for (let step = 0; step < 10; step++) {
    await wheelUp(root, 1, 260)
    if (step % 2 === 0) await timeline.send(partDelta(streamID, `Chunk ${step} of the streamed reply. `))
    if (step === 3) await timeline.send(partUpdated(shell(tailShellID, "running", lines(18), "run tail step")))
    if (step === 6) await timeline.send(partUpdated(shell(tailShellID, "completed", lines(42), "run tail step")))
  }
  await page.waitForTimeout(200)
  const blank = await readBlankWatch(root)
  expect(
    blank.blankFrames,
    `viewport blanked ${blank.blankFrames}/${blank.frames} frames (minRows=${blank.minRows} maxRows=${blank.maxRows} firstRowAt=${blank.firstRowAt}ms lastBlankAt=${blank.lastBlankAt}ms) worst=${blank.worst} firstBlank=${JSON.stringify(blank.firstBlank)}`,
  ).toBe(0)
})

test("scrolling back down from the top of a long transcript reaches the bottom without yanking", async ({
  page,
}) => {
  test.setTimeout(60_000)
  // No streaming here: isolate the plain top-to-bottom descent the user says is still broken from the
  // stream-below-the-fold case the previous fix covered. A completed tail so the transcript is static.
  const timeline = await setupTimeline(page, {
    messages: [
      ...heterogeneousHistory(96),
      userMessage(),
      assistantMessage([textPart("prt_1001_tail_text", "Done.")], { completed: true }),
    ],
    settings: { shellToolPartsExpanded: true },
    cpuRate: 4,
    reducedMotion: true,
  })
  void timeline
  const root = page.locator(scroller, { has: page.locator("[data-timeline-row]") })
  await expect(root).toBeVisible()
  await expect.poll(() => root.evaluate((el) => el.querySelectorAll("[data-timeline-key]").length)).toBeGreaterThan(0)

  // Climb all the way to the top so the whole descent runs over rows that were estimated (not yet
  // measured at their real heights) — the condition under which a bad estimate yanks the reader.
  // Wheel up hard AND pin scrollTop to 0 each step: scrolling up through unmeasured rows that measure
  // taller than their estimate makes core add to scrollTop to preserve place, which cancels a plain
  // wheel and can strand the climb partway (observed: it stalls around 4000px). Re-pinning to 0 until
  // it sticks defeats that so we deterministically reach the top.
  for (let step = 0; step < 30; step++) {
    await root.evaluate((element) => {
      element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -1200 }))
      element.scrollTop = 0
    })
    await page.waitForTimeout(90)
    if ((await root.evaluate((el) => Math.round(el.scrollTop))) <= 4) break
  }
  await page.waitForTimeout(300)
  await root.evaluate((element) => {
    element.scrollTop = 0
  })
  await page.waitForTimeout(200)
  const top = await root.evaluate((el) => Math.round(el.scrollTop))
  expect(top, "reader should be at the very top before descending").toBeLessThan(8)

  // Now descend to the bottom, watching every frame for a backward yank or a blank.
  await installDescentWatch(root)
  await installBlankWatch(root)
  const geom = await root.evaluate((el) => ({
    scrollHeight: Math.round(el.scrollHeight),
    clientHeight: Math.round(el.clientHeight),
  }))
  // The total grows as unmeasured rows are measured on the way down (a real height beats its
  // estimate), so a step budget fixed from the top's scrollHeight strands the descent short of the
  // bottom. Wheel until actually at the bottom, with a generous cap as the only backstop.
  const stepsToBottom = Math.ceil((geom.scrollHeight * 2) / 480) + 40
  for (let step = 0; step < stepsToBottom; step++) {
    await wheelDown(root, 1, 480)
    if ((await root.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)) <= 2) break
  }
  await page.waitForTimeout(300)
  const descent = await readDescentWatch(root)
  const blank = await readBlankWatch(root)
  const end = await root.evaluate((el) => ({
    scrollTop: Math.round(el.scrollTop),
    scrollHeight: Math.round(el.scrollHeight),
    clientHeight: Math.round(el.clientHeight),
  }))

  expect(
    blank.blankFrames,
    `viewport blanked ${blank.blankFrames}/${blank.frames} frames during the descent worst=${blank.worst}`,
  ).toBe(0)
  expect(
    descent.backwardJumps,
    `descent yanked the reader back up ${descent.backwardJumps} times (maxBackward=${descent.maxBackward}px totalBackward=${descent.totalBackward}px over ${descent.frames} frames) worst=${descent.worst}`,
  ).toBe(0)
  expect(
    end.scrollHeight - end.clientHeight - end.scrollTop,
    `descent must land at the true bottom (scrollTop=${end.scrollTop} scrollHeight=${end.scrollHeight} clientHeight=${end.clientHeight})`,
  ).toBeLessThan(8)
})

test("holds the reader's place while the agent streams after scrolling up a long transcript", async ({
  page,
}, testInfo) => {
  const streamID = "prt_1001_timeline_tail_text"
  const tailShellID = "prt_1001_timeline_tail_shell"
  const timeline = await setupTimeline(page, {
    messages: [
      ...heterogeneousHistory(96),
      userMessage(),
      assistantMessage([textPart(streamID, "Working on it. ")], { completed: false }),
    ],
    settings: { shellToolPartsExpanded: true },
    cpuRate: 4,
    reducedMotion: true,
  })
  const root = page.locator(scroller, { has: page.locator("[data-timeline-row]") })
  await expect(root).toBeVisible()
  // Land in the middle and detach the follow-the-bottom behaviour.
  await wheelUp(root, 8)
  await page.waitForTimeout(300)
  // Rows must be present at this offset before we can anchor to one; a blank here is its own bug,
  // covered by the blank-watch test above, so wait it out to isolate the place-holding invariant.
  await expect
    .poll(() => root.evaluate((element) => element.querySelectorAll("[data-timeline-key]").length))
    .toBeGreaterThan(0)

  // Pick the row nearest the middle of the viewport as the anchor the reader is looking at.
  const picked = await root.evaluate((element) => {
    const view = element.getBoundingClientRect()
    const middle = (view.top + view.bottom) / 2
    const rows = [...element.querySelectorAll<HTMLElement>("[data-timeline-key]")]
    let best: { key: string; distance: number } | undefined
    for (const row of rows) {
      const rect = row.getBoundingClientRect()
      if (rect.height <= 0 || rect.bottom <= view.top || rect.top >= view.bottom) continue
      const distance = Math.abs((rect.top + rect.bottom) / 2 - middle)
      if (!best || distance < best.distance) best = { key: row.dataset.timelineKey!, distance }
    }
    return {
      key: best?.key,
      diagnostic: `rows=${rows.length} scrollTop=${Math.round(element.scrollTop)} scrollHeight=${Math.round(
        element.scrollHeight,
      )} clientHeight=${Math.round(element.clientHeight)}`,
    }
  })
  const anchorKey = picked.key
  expect(anchorKey, `anchor row inside viewport after scrolling up (${picked.diagnostic})`).toBeTruthy()
  const beforeTop = await root.evaluate((element) => element.scrollTop)

  const regions = defineVisualRegions({ anchor: { selector: `[data-timeline-key="${anchorKey}"]` } })
  await startVisualProbe(page, regions)
  // The agent keeps streaming at the bottom while the reader stays put: grow the tail text, then
  // append a shell block, then grow it. Every one of these is a count/height change far below the
  // viewport that must not disturb the anchor the reader is reading.
  await timeline.send(partDelta(streamID, "Streaming the first chunk of the reply. "), 120)
  await timeline.send(partDelta(streamID, "Streaming a second, longer chunk of the reply. "), 120)
  await timeline.send(partUpdated(shell(tailShellID, "running", lines(10), "run tail step")), 150)
  await timeline.send(partUpdated(shell(tailShellID, "running", lines(30), "run tail step")), 150)
  await timeline.send(partDelta(streamID, "Still going after the shell output landed below. "), 120)
  await timeline.send(partUpdated(shell(tailShellID, "completed", lines(48), "run tail step")), 200)
  const trace = await stopVisualProbe<keyof typeof regions>(page)
  const afterTop = await root.evaluate((element) => element.scrollTop)
  expect(Math.abs(afterTop - beforeTop), "scrollTop must not jump while streaming below the fold").toBeLessThan(4)
  await reportVisualStability(
    testInfo,
    "streaming-below-scrolled-reader",
    trace,
    visualPlan(regions, [
      { type: "required", regions: ["anchor"] },
      { type: "unique", regions: ["anchor"] },
      { type: "stable", regions: ["anchor"] },
      { type: "fixed", regions: ["anchor"], tolerance: 2 },
      { type: "opacity", regions: "all" },
      { type: "continuity", regions: "all" },
      { type: "motion", regions: "all", maxPositionReversals: 0 },
    ]),
  )
})


