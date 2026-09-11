import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createAutoScroll } from "@trapgaint-ai/ui/hooks"

/** happy-dom reports 0 for both metrics, which reads as "cannot scroll" and short-circuits
 *  every follow path before it gets as far as the decision under test. */
const scroller = () => {
  const element = document.createElement("div")
  Object.defineProperty(element, "scrollHeight", { value: 1000 })
  Object.defineProperty(element, "clientHeight", { value: 400 })
  document.body.append(element)
  return element
}
const settled = () => new Promise<void>((resolve) => queueMicrotask(() => resolve()))

/** A tool card, diff or terminal block: it scrolls itself, and says so with `data-scrollable`. */
const nestedScrollable = (parent: HTMLElement, scrollTop: number) => {
  const element = document.createElement("div")
  element.setAttribute("data-scrollable", "")
  Object.defineProperty(element, "scrollHeight", { value: 500 })
  Object.defineProperty(element, "clientHeight", { value: 200 })
  element.scrollTop = scrollTop
  parent.append(element)
  return element
}

/** Solid effects do not run under these conditions, so the listener the hook binds for itself
 *  never attaches. Binding the same handler by hand is what makes the wheel path reachable. */
const wheel = (target: EventTarget, deltaY: number) => {
  target.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true }))
}

const harness = async (suppress: () => boolean) => {
  const element = scroller()
  let auto!: ReturnType<typeof createAutoScroll>
  const dispose = createRoot((dispose) => {
    auto = createAutoScroll({ working: () => true, suppress })
    auto.scrollRef(element)
    return dispose
  })
  element.addEventListener("wheel", auto.handleWheel)
  // The mount-time follow is forced, so let it land and start from a known offset.
  await settled()
  element.scrollTop = 0
  return { element, auto, cleanup: () => (dispose(), element.remove()) }
}

test("does not follow the bottom while a reader-driven resize is in flight", async () => {
  const { element, auto, cleanup } = await harness(() => true)

  auto.scrollToBottom()

  expect(element.scrollTop).toBe(0)
  cleanup()
})

test("detaches rather than snapping down when the resize left the end out of reach", async () => {
  let suppressed = true
  const { element, auto, cleanup } = await harness(() => suppressed)

  auto.scrollToBottom()
  expect(element.scrollTop).toBe(0)

  // A terminal card expanded mid-run stops growing when its command ends. Following again
  // at that point is the same yank, just late, so the reader is treated as scrolled away.
  suppressed = false
  auto.scrollToBottom()

  expect(element.scrollTop).toBe(0)
  expect(auto.userScrolled()).toBe(true)
  cleanup()
})

test("resumes following when the resize window closes with the reader still at the end", async () => {
  let suppressed = true
  const { element, auto, cleanup } = await harness(() => suppressed)
  element.scrollTop = 595

  auto.scrollToBottom()
  expect(element.scrollTop).toBe(595)

  suppressed = false
  auto.scrollToBottom()

  expect(element.scrollTop).toBe(1000)
  expect(auto.userScrolled()).toBe(false)
  cleanup()
})

test("scrolling back to the end re-arms the follow after a suppressed resize", async () => {
  let suppressed = true
  const { element, auto, cleanup } = await harness(() => suppressed)

  auto.scrollToBottom()
  // 600 is the last scrollable offset for these metrics, so this is the reader coming back
  // to the end under their own steam while the card is still growing.
  element.scrollTop = 600
  auto.handleScroll()

  suppressed = false
  auto.scrollToBottom()

  expect(element.scrollTop).toBe(600)
  expect(auto.userScrolled()).toBe(false)
  cleanup()
})

test("jumping to the latest still reaches the bottom while suppressed", async () => {
  const { element, auto, cleanup } = await harness(() => true)

  auto.forceScrollToBottom()

  expect(element.scrollTop).toBe(1000)
  cleanup()
})

test("a scroll up over a tool card already at its top detaches the follow", async () => {
  const { element, auto, cleanup } = await harness(() => false)
  const card = nestedScrollable(element, 0)

  // The card cannot absorb an upward gesture from its own top, so the browser chains the rest
  // to the transcript. Reading that as "the card handled it" is what left the follow armed
  // while the reader was moving away from the end, and put them straight back at the bottom.
  wheel(card, -120)

  expect(auto.userScrolled()).toBe(true)
  cleanup()
})

test("a scroll up a tool card can absorb itself leaves the follow alone", async () => {
  const { element, auto, cleanup } = await harness(() => false)
  const card = nestedScrollable(element, 300)

  wheel(card, -120)

  expect(auto.userScrolled()).toBe(false)
  cleanup()
})

test("a scroll up detaches even when it starts inside the bottom band", async () => {
  const { element, auto, cleanup } = await harness(() => false)
  element.scrollTop = 600
  auto.handleScroll()
  const card = nestedScrollable(element, 0)

  // A few pixels off the end, with the pointer over a tool card, is the easiest way to hit
  // this: neither the card nor the band should be reading the nudge as "not the reader".
  wheel(card, -4)
  element.scrollTop = 596
  auto.handleScroll()

  expect(auto.userScrolled()).toBe(true)
  cleanup()
})

test("being put back at the end does not undo a scroll up the reader just made", async () => {
  const { element, auto, cleanup } = await harness(() => false)
  element.scrollTop = 600
  auto.handleScroll()

  wheel(element, -400)
  element.scrollTop = 200
  auto.handleScroll()
  expect(auto.userScrolled()).toBe(true)

  // The virtualiser pinning its last row, the prompt dock growing, an anchor correction: each
  // one writes the end back and shows up here as a scroll down that nobody asked for.
  element.scrollTop = 600
  auto.handleScroll()

  expect(auto.userScrolled()).toBe(true)
  cleanup()
})

test("scrolling back down to the end re-arms the follow", async () => {
  const { element, auto, cleanup } = await harness(() => false)
  element.scrollTop = 600
  auto.handleScroll()

  wheel(element, -400)
  element.scrollTop = 200
  auto.handleScroll()
  expect(auto.userScrolled()).toBe(true)

  wheel(element, 400)
  element.scrollTop = 600
  auto.handleScroll()

  expect(auto.userScrolled()).toBe(false)
  cleanup()
})
