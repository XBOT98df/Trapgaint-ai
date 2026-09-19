import { base64Encode } from "@trapgaint-ai/core/util/encode"
import { expect, test, type Locator, type Page } from "@playwright/test"
import {
  defineVisualRegions,
  reportVisualStability,
  startVisualProbe,
  stopVisualProbe,
  visualPlan,
} from "../../utils/visual-stability"
import { mockTrapGaintServer } from "../../utils/mock-server"
import { installSseTransport } from "../../utils/sse-transport"
import { expectSessionTitle } from "../../utils/waits"
import {
  assistantMessage,
  directory,
  partDelta,
  partUpdated,
  project,
  session,
  sessionID,
  shell,
  textPart,
  title,
  type TimelineEvent,
  type TimelineMessage,
  userMessage,
} from "./fixture"

// The shipped scroll specs preload the ENTIRE transcript (fixture `pageMessages` returns every
// message with no cursor), so `session.history.more()` is false and the reader never pages. But a
// long real conversation loads only its tail up front and pages older turns in AS THE READER
// SCROLLS UP — a server round-trip that prepends hundreds of rows above the viewport while the
// agent is still streaming at the bottom. That prepend-under-a-scrolled-reader is the one path the
// black-screen / jump-to-first-message / "stuck" reports point at, and it is exactly what the
// preload harness cannot exercise. This spec drives real cursor paging so the reader scrolls up
// THROUGH live page loads.

const LINE = "Existing session content keeps the virtual timeline realistic. "
const scroller = ".scroll-view__viewport"
const streamID = "prt_stream_tail_text"
const tailShellID = "prt_stream_tail_shell"

function lines(count: number) {
  return Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n")
}

function tall(id: string, paragraphs: number) {
  return textPart(id, `Tall ${id}. ${LINE.repeat(paragraphs)}`)
}

// Oldest -> newest, heights cycled wildly so unmeasured rows above the fold estimate poorly — the
// condition under which a prepend's offset maths goes wrong.
function pagedHistory(turns: number): TimelineMessage[] {
  return Array.from({ length: turns }, (_, index) => {
    const key = String(index).padStart(4, "0")
    const userIDk = `msg_p${key}_user`
    const assistantIDk = `msg_p${key}_assistant`
    const created = 1690000000000 + index * 10_000
    const shape = index % 3
    const parts =
      shape === 0
        ? [textPart(`prt_p${key}_text`, `Short reply ${index}.`)]
        : shape === 1
          ? [tall(`prt_p${key}_text`, 10)]
          : [
              textPart(`prt_p${key}_lead`, `Ran a command for turn ${index}.`),
              shell(`prt_p${key}_shell`, "completed", lines(20), `run step ${index}`),
            ]
    return [
      userMessage([{ id: `prt_p${key}_user`, type: "text", text: `Turn ${index}: keep going.` }], {
        id: userIDk,
        created,
      }),
      assistantMessage(parts, { id: assistantIDk, parentID: userIDk, created: created + 1_000 }),
    ]
  }).flat()
}

const provider = {
  all: [
    {
      id: "trapgaint",
      name: "TrapGaint",
      models: { "claude-opus-4-6": { id: "claude-opus-4-6", name: "Claude Opus 4.6", limit: { context: 200_000 } } },
    },
  ],
  connected: ["trapgaint"],
  default: { providerID: "trapgaint", modelID: "claude-opus-4-6" },
}

// Real cursor paging: the initial request (no cursor) serves the newest `limit`, each page carries
// a cursor to the next older window, and older pages arrive after a small network delay — the async
// gap the reported black frame lives in.
async function setupPagedTimeline(page: Page, turns: number) {
  const messages: TimelineMessage[] = [
    ...pagedHistory(turns),
    userMessage(),
    assistantMessage([textPart(streamID, "Working on it. ")], { completed: false }),
  ]
  const pages: { before?: string; limit: number }[] = []
  const transport = await installSseTransport<TimelineEvent>(page, {
    server: `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`,
    retry: 20,
  })
  await mockTrapGaintServer(page, {
    directory,
    project: project(),
    provider,
    sessions: [session()],
    sessionStatus: { [sessionID]: { type: "busy" } },
    beforeMessagesResponse: ({ before }) => new Promise((resolve) => setTimeout(resolve, before ? 40 : 0)),
    pageMessages: (_id, limit, before) => {
      pages.push({ before, limit })
      const end = before ? messages.findIndex((message) => message.info.id === before) : messages.length
      const start = Math.max(0, end - limit)
      return { items: messages.slice(start, end), cursor: start > 0 ? messages[start]!.info.id : undefined }
    },
  })
  await page.addInitScript(() => {
    localStorage.setItem(
      "settings.v3",
      JSON.stringify({
        general: { shellToolPartsExpanded: true, showSessionProgressBar: true },
      }),
    )
  })
  await page.emulateMedia({ reducedMotion: "reduce" })
  await page.setViewportSize({ width: 900, height: 700 })
  await page.goto(`/${base64Encode(directory)}/session/${sessionID}`)
  await transport.waitForConnection()
  await expectSessionTitle(page, title)
  const devtools = await page.context().newCDPSession(page)
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 })
  return {
    pages,
    async send(event: TimelineEvent, delay = 0) {
      await transport.send(event)
      if (delay) await page.waitForTimeout(delay)
    },
  }
}

// Wheel the reader up one chunk: the WheelEvent opens the auto-scroll "reader is driving" window
// and marks the scroll gesture that turns the resulting scroll into history paging; the scrollTop
// write is what actually moves a headless viewport.
async function wheelUp(root: Locator, chunk: number) {
  await root.evaluate((element, chunk) => {
    element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -chunk }))
    element.scrollTop -= chunk
  }, chunk)
  await root.page().waitForTimeout(90)
}

// A blank frame is zero rendered rows while the viewport is genuinely scrollable (content above and
// below). Per-frame work is a single querySelectorAll count — no layout read — so the sampler does
// not itself perturb the virtualiser and mask the race; the reflow reads are paid only once a frame
// is already blank, to confirm it was scrollable rather than an empty-but-short transcript.
async function installBlankWatch(root: Locator) {
  await root.evaluate((element) => {
    const state = { frames: 0, blankFrames: 0, minRows: Number.POSITIVE_INFINITY, maxRows: 0, worst: "" }
    let running = true
    const tick = () => {
      if (!running) return
      const rows = element.querySelectorAll("[data-timeline-key]").length
      state.frames += 1
      state.minRows = Math.min(state.minRows, rows)
      state.maxRows = Math.max(state.maxRows, rows)
      if (rows === 0) {
        const scrollHeight = Math.round(element.scrollHeight)
        const viewportH = Math.round(element.clientHeight)
        if (scrollHeight - viewportH > 4) {
          state.blankFrames += 1
          state.worst = JSON.stringify({ rows, viewportH, scrollHeight, scrollTop: Math.round(element.scrollTop) })
        }
      }
      requestAnimationFrame(tick)
    }
    ;(window as unknown as { __blankWatch: typeof state }).__blankWatch = state
    ;(window as unknown as { __stopBlankWatch: () => void }).__stopBlankWatch = () => {
      running = false
    }
    requestAnimationFrame(tick)
  })
}

async function readBlankWatch(root: Locator) {
  return root.evaluate(() => {
    const w = window as unknown as {
      __blankWatch: { frames: number; blankFrames: number; minRows: number; maxRows: number; worst: string }
      __stopBlankWatch?: () => void
    }
    w.__stopBlankWatch?.()
    return w.__blankWatch
  })
}

const rowCount = (root: Locator) => root.evaluate((element) => element.querySelectorAll("[data-timeline-key]").length)

test("scrolling up a paged transcript while the agent streams never blanks the viewport", async ({ page }) => {
  const timeline = await setupPagedTimeline(page, 150)
  const root = page.locator(scroller, { has: page.locator("[data-timeline-row]") })
  await expect(root).toBeVisible()
  await expect.poll(() => rowCount(root)).toBeGreaterThan(0)
  await installBlankWatch(root)
  // Wheel up in chunks while the agent streams at the bottom — every couple of steps drags the
  // reader back into the top zone, which pages older turns in under them.
  for (let step = 0; step < 16; step++) {
    await wheelUp(root, 260)
    if (step % 2 === 0) await timeline.send(partDelta(streamID, `Chunk ${step} of the streamed reply. `))
    if (step === 5) await timeline.send(partUpdated(shell(tailShellID, "running", lines(18), "run tail step")))
    if (step === 9) await timeline.send(partUpdated(shell(tailShellID, "completed", lines(42), "run tail step")))
  }
  await page.waitForTimeout(300)
  const blank = await readBlankWatch(root)
  // The scenario is only meaningful if it actually paged older history in (not a preloaded list).
  expect(timeline.pages.length, `history pages requested: ${JSON.stringify(timeline.pages)}`).toBeGreaterThan(1)
  expect(
    blank.blankFrames,
    `viewport blanked ${blank.blankFrames}/${blank.frames} frames (minRows=${blank.minRows} maxRows=${blank.maxRows}) worst=${blank.worst}`,
  ).toBe(0)
})

test("holds the reader's place after paging history while the agent streams", async ({ page }, testInfo) => {
  const timeline = await setupPagedTimeline(page, 150)
  const root = page.locator(scroller, { has: page.locator("[data-timeline-row]") })
  await expect(root).toBeVisible()
  await expect.poll(() => rowCount(root)).toBeGreaterThan(0)
  // Scroll up to page older history in, then settle so no paging or correction is still writing
  // scrollTop before we anchor.
  for (let step = 0; step < 10; step++) await wheelUp(root, 300)
  await expect.poll(() => timeline.pages.length, "history must page in").toBeGreaterThan(1)
  await page.waitForTimeout(400)
  await expect.poll(() => rowCount(root)).toBeGreaterThan(0)

  // Anchor the row nearest the middle of the viewport — the one the reader is looking at.
  const picked = await root.evaluate((element) => {
    const view = element.getBoundingClientRect()
    const middle = (view.top + view.bottom) / 2
    let best: { key: string; distance: number } | undefined
    for (const row of element.querySelectorAll<HTMLElement>("[data-timeline-key]")) {
      const rect = row.getBoundingClientRect()
      if (rect.height <= 0 || rect.bottom <= view.top || rect.top >= view.bottom) continue
      const distance = Math.abs((rect.top + rect.bottom) / 2 - middle)
      if (!best || distance < best.distance) best = { key: row.dataset.timelineKey!, distance }
    }
    return { key: best?.key, diagnostic: `rows=${element.querySelectorAll("[data-timeline-key]").length}` }
  })
  expect(picked.key, `anchor row inside viewport after paging (${picked.diagnostic})`).toBeTruthy()
  const beforeTop = await root.evaluate((element) => element.scrollTop)

  const regions = defineVisualRegions({ anchor: { selector: `[data-timeline-key="${picked.key}"]` } })
  await startVisualProbe(page, regions)
  // Agent keeps streaming at the bottom while the reader stays parked in history.
  await timeline.send(partDelta(streamID, "Streaming the first chunk of the reply. "), 120)
  await timeline.send(partUpdated(shell(tailShellID, "running", lines(12), "run tail step")), 150)
  await timeline.send(partUpdated(shell(tailShellID, "running", lines(32), "run tail step")), 150)
  await timeline.send(partDelta(streamID, "Still going after the shell output landed below. "), 120)
  await timeline.send(partUpdated(shell(tailShellID, "completed", lines(48), "run tail step")), 200)
  const trace = await stopVisualProbe<keyof typeof regions>(page)
  const afterTop = await root.evaluate((element) => element.scrollTop)
  expect(Math.abs(afterTop - beforeTop), "scrollTop must not jump while streaming below the fold").toBeLessThan(4)
  await reportVisualStability(
    testInfo,
    "streaming-after-paged-history",
    trace,
    visualPlan(regions, [
      { type: "required", regions: ["anchor"] },
      { type: "unique", regions: ["anchor"] },
      { type: "stable", regions: ["anchor"] },
      { type: "fixed", regions: ["anchor"], tolerance: 2 },
      { type: "continuity", regions: "all" },
      { type: "motion", regions: "all", maxPositionReversals: 0 },
    ]),
  )
})
