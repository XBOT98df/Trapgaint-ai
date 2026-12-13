import { expect, test } from "@playwright/test"
import {
  defineVisualRegions,
  reportVisualStability,
  startVisualProbe,
  stopVisualProbe,
  visualPlan,
} from "../../utils/visual-stability"
import { historyMessages, setupTimeline } from "./fixture"

const firstMessageID = "msg_00000_history_a_user"
const messagePath = /^\/(?:api\/)?session\/[^/]+\/message$/

test("toggling Background tasks preserves a reader's place mid-history", async ({ page }, testInfo) => {
  await setupTimeline(page, {
    messages: historyMessages(64),
    settings: { newLayoutDesigns: true },
    reducedMotion: true,
  })

  const scroller = page.locator(".scroll-view__viewport", { has: page.locator("[data-timeline-row]") })
  await expect(scroller.getByText(/^Historical response 63\./)).toBeInViewport()
  await scroller.evaluate((element) => {
    element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -1_000 }))
    element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.45
  })

  // The old range can remain mounted while the virtualizer measures the new rows.
  // Track the nearest message, excluding the empty space between turns.
  const readAnchor = () =>
    scroller.evaluate((element) => {
      const viewport = element.getBoundingClientRect()
      const middle = (viewport.top + viewport.bottom) / 2
      const remaining = element.scrollHeight - element.clientHeight - element.scrollTop
      if (Math.min(element.scrollTop, remaining) < element.clientHeight) return
      return [...element.querySelectorAll<HTMLElement>("[data-timeline-key]")]
        .filter((row) => row.querySelector("[data-message-id]"))
        .map((row) => {
          const rect = row.getBoundingClientRect()
          return {
            key: row.dataset.timelineKey,
            offset: rect.top - viewport.top,
            scrollTop: element.scrollTop,
            distance: Math.abs((rect.top + rect.bottom) / 2 - middle),
            visible: rect.height > 0 && rect.bottom > viewport.top && rect.top < viewport.bottom,
          }
        })
        .filter((row) => row.visible && row.key)
        .sort((a, b) => a.distance - b.distance)[0]
    })
  let anchor: Awaited<ReturnType<typeof readAnchor>>
  await expect
    .poll(async () => {
      const previous = anchor
      anchor = await readAnchor()
      return (
        !!anchor?.key &&
        anchor.key === previous?.key &&
        anchor.offset === previous.offset &&
        anchor.scrollTop === previous.scrollTop &&
        anchor.distance === previous.distance
      )
    }, "the same message must settle near the middle of the history")
    .toBe(true)
  await expect(page.locator(`[data-message-id="${firstMessageID}"]`)).toBeHidden()

  await scroller.evaluate((element) => {
    ;(window as unknown as { __backgroundTasksScroller?: Element }).__backgroundTasksScroller = element
    const state = {
      frames: 0,
      blankFrames: 0,
      minRows: Number.POSITIVE_INFINITY,
      minScrollTop: element.scrollTop,
      originalConnected: true,
      running: true,
    }
    const tick = () => {
      if (!state.running) return
      const original = (window as unknown as { __backgroundTasksScroller?: Element }).__backgroundTasksScroller
      const rows = element.querySelectorAll("[data-timeline-key]").length
      state.frames += 1
      state.minRows = Math.min(state.minRows, rows)
      state.minScrollTop = Math.min(state.minScrollTop, element.scrollTop)
      state.originalConnected &&= original === element && element.isConnected
      if (rows === 0 && element.scrollHeight - element.clientHeight > 4) state.blankFrames += 1
      requestAnimationFrame(tick)
    }
    ;(window as unknown as { __backgroundTasksBlankWatch?: typeof state }).__backgroundTasksBlankWatch = state
    requestAnimationFrame(tick)
  })

  const messageRequests: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (request.method() === "GET" && messagePath.test(url.pathname)) messageRequests.push(url.pathname)
  })
  const route = page.url()
  const regions = defineVisualRegions({ anchor: { selector: `[data-timeline-key="${anchor!.key}"]` } })
  await startVisualProbe(page, regions)

  await page.getByRole("button", { name: "Background tasks" }).click()
  await expect(page.getByRole("region", { name: "Background tasks" })).toBeVisible()
  await expect(page).toHaveURL(route)
  await expect(page.locator(`[data-message-id="${firstMessageID}"]`)).toBeHidden()
  expect(
    await scroller.evaluate(
      (element) => (window as unknown as { __backgroundTasksScroller?: Element }).__backgroundTasksScroller === element,
    ),
    "the timeline must keep the same scroll container",
  ).toBe(true)

  await expect
    .poll(() =>
      scroller.evaluate(
        (element, expected) => {
          const row = [...element.querySelectorAll<HTMLElement>("[data-timeline-key]")].find(
            (candidate) => candidate.dataset.timelineKey === expected.key,
          )
          if (!row) return Number.POSITIVE_INFINITY
          const offset = row.getBoundingClientRect().top - element.getBoundingClientRect().top
          return Math.abs(offset - expected.offset)
        },
        { key: anchor!.key, offset: anchor!.offset },
      ),
    )
    .toBeLessThanOrEqual(2)

  await page.getByRole("region", { name: "Background tasks" }).getByRole("button", { name: "Close" }).click()
  await expect(page.getByRole("region", { name: "Background tasks" })).toBeHidden()
  await expect(page).toHaveURL(route)
  await expect(page.locator(`[data-message-id="${firstMessageID}"]`)).toBeHidden()
  expect(
    await scroller.evaluate(
      (element) => (window as unknown as { __backgroundTasksScroller?: Element }).__backgroundTasksScroller === element,
    ),
    "closing Background tasks must keep the same scroll container",
  ).toBe(true)
  await expect
    .poll(() =>
      scroller.evaluate(
        (element, expected) => {
          const row = [...element.querySelectorAll<HTMLElement>("[data-timeline-key]")].find(
            (candidate) => candidate.dataset.timelineKey === expected.key,
          )
          if (!row) return Number.POSITIVE_INFINITY
          const offset = row.getBoundingClientRect().top - element.getBoundingClientRect().top
          return Math.abs(offset - expected.offset)
        },
        { key: anchor!.key, offset: anchor!.offset },
      ),
    )
    .toBeLessThanOrEqual(2)

  await page.waitForTimeout(3_500)
  const blank = await page.evaluate(() => {
    const state = (
      window as unknown as {
        __backgroundTasksBlankWatch: {
          frames: number
          blankFrames: number
          minRows: number
          minScrollTop: number
          originalConnected: boolean
          running: boolean
        }
      }
    ).__backgroundTasksBlankWatch
    state.running = false
    return state
  })
  expect(
    blank.blankFrames,
    `timeline blanked ${blank.blankFrames}/${blank.frames} frames (minRows=${blank.minRows})`,
  ).toBe(0)
  expect(blank.originalConnected, "the original scroll container must remain connected throughout the transition").toBe(
    true,
  )
  expect(blank.minScrollTop, "the timeline must never jump to the beginning of history").toBeGreaterThan(
    Math.min(100, anchor!.scrollTop / 2),
  )
  expect(messageRequests, "toggling Background tasks must not reload session messages").toEqual([])

  const trace = await stopVisualProbe<keyof typeof regions>(page)
  await reportVisualStability(
    testInfo,
    "background-tasks-mid-history",
    trace,
    visualPlan(regions, [
      { type: "required", regions: ["anchor"] },
      { type: "unique", regions: ["anchor"] },
      { type: "stable", regions: ["anchor"] },
      { type: "fixed", regions: ["anchor"], tolerance: 2 },
      { type: "opacity", regions: "all" },
      { type: "continuity", regions: "all" },
    ]),
  )
})
