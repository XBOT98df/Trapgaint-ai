import { describe, expect, test } from "bun:test"
import {
  canScrollKey,
  resolveThumbState,
  SCROLL_VIEW_MIN_THUMB_HEIGHT,
  SCROLL_VIEW_TRACK_PADDING,
  scrollKey,
  scrollTopFromThumbPointer,
  thumbGeometry,
} from "./scroll-view"

describe("scrollKey", () => {
  test("maps plain navigation keys", () => {
    expect(scrollKey({ key: "PageDown", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false })).toBe(
      "page-down",
    )
    expect(scrollKey({ key: "ArrowUp", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false })).toBe("up")
  })

  test("ignores modified keybinds", () => {
    expect(
      scrollKey({ key: "ArrowDown", altKey: false, ctrlKey: false, metaKey: true, shiftKey: false }),
    ).toBeUndefined()
    expect(scrollKey({ key: "PageUp", altKey: false, ctrlKey: true, metaKey: false, shiftKey: false })).toBeUndefined()
    expect(scrollKey({ key: "End", altKey: false, ctrlKey: false, metaKey: false, shiftKey: true })).toBeUndefined()
  })

  test("maps space and shift-space directions", () => {
    expect(scrollKey({ key: " ", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false })).toBe("page-down")
    expect(scrollKey({ key: " ", altKey: false, ctrlKey: false, metaKey: false, shiftKey: true })).toBe("page-up")
  })
})

describe("canScrollKey", () => {
  const element = (scrollTop: number, clientHeight = 100, scrollHeight = 300) =>
    ({ scrollTop, clientHeight, scrollHeight }) as HTMLElement

  test("owns upward keys only above the top boundary", () => {
    expect(canScrollKey(element(50), "page-up")).toBe(true)
    expect(canScrollKey(element(0), "page-up")).toBe(false)
  })

  test("owns downward keys only before the bottom boundary", () => {
    expect(canScrollKey(element(50), "page-down")).toBe(true)
    expect(canScrollKey(element(200), "page-down")).toBe(false)
    expect(canScrollKey(element(0, 100, 100), "page-down")).toBe(false)
  })
})

describe("scrollTopFromThumbPointer", () => {
  test("keeps downward thumb movement monotonic when content height changes", () => {
    const first = scrollTopFromThumbPointer({
      pointer: 300,
      viewportTop: 100,
      grabOffset: 12,
      clientHeight: 600,
      scrollHeight: 6_000,
      thumbHeight: 60,
    })
    const second = scrollTopFromThumbPointer({
      pointer: 320,
      viewportTop: 100,
      grabOffset: 12,
      clientHeight: 600,
      scrollHeight: 60_000,
      thumbHeight: 32,
    })

    expect(second).toBeGreaterThan(first)
  })

  test("clamps pointer positions to the scroll range", () => {
    const input = {
      viewportTop: 100,
      grabOffset: 12,
      clientHeight: 600,
      scrollHeight: 6_000,
      thumbHeight: 60,
    }
    expect(scrollTopFromThumbPointer({ ...input, pointer: 0 })).toBe(0)
    expect(scrollTopFromThumbPointer({ ...input, pointer: 1_000 })).toBe(5_400)
  })

  test("uses scrollClientHeight when the thumb track differs from the viewport", () => {
    const input = {
      pointer: 400,
      viewportTop: 100,
      grabOffset: 0,
      clientHeight: 400,
      scrollClientHeight: 800,
      scrollHeight: 8_000,
      thumbHeight: 40,
    }
    // track usable = 400 - 16 - 40 = 344; thumbTop = 400 - 100 - 8 = 292
    // maxScroll = 8000 - 800 = 7200 → 292/344 * 7200
    expect(scrollTopFromThumbPointer(input)).toBeCloseTo((292 / 344) * 7200)
  })
})

describe("thumbGeometry", () => {
  test("reports no overflow when the content fits, or before it is measured", () => {
    expect(thumbGeometry({ scrollTop: 0, scrollHeight: 400, clientHeight: 400 }).overflowing).toBe(false)
    expect(thumbGeometry({ scrollTop: 0, scrollHeight: 0, clientHeight: 0 }).overflowing).toBe(false)
  })

  test("keeps the thumb at its floor for very long content and inside the track", () => {
    const geometry = thumbGeometry({ scrollTop: 99_400, scrollHeight: 100_000, clientHeight: 600 })

    expect(geometry.height).toBe(SCROLL_VIEW_MIN_THUMB_HEIGHT)
    // Fully scrolled: the thumb's far edge lands on the far edge of the padded track.
    expect(geometry.top + geometry.height).toBeCloseTo(600 - SCROLL_VIEW_TRACK_PADDING)
  })

  test("measures against an external track rather than the viewport when one is given", () => {
    const viewport = thumbGeometry({ scrollTop: 0, scrollHeight: 4_000, clientHeight: 800 })
    const track = thumbGeometry({ scrollTop: 0, scrollHeight: 4_000, clientHeight: 800, trackClientHeight: 400 })

    expect(track.height).toBeLessThan(viewport.height)
  })
})

describe("resolveThumbState", () => {
  const base = { everOverflowed: true, overflowing: true, hovered: false, scrolling: false, dragging: false } as const

  test("never mounts a thumb the consumer opted out of", () => {
    // The transcript passes `none`. Mounting anyway left a transparent, interactive strip down
    // its edge that captured pointer-downs, and a resize observer measuring a thumb nobody draws.
    const state = resolveThumbState({ ...base, visibility: "none", scrolling: true, hovered: true, dragging: true })

    expect(state.mounted).toBe(false)
    expect(state.visible).toBe(false)
  })

  test("stays mounted through a momentary non-overflow and only fades", () => {
    const state = resolveThumbState({ ...base, visibility: "hover", overflowing: false, scrolling: true })

    expect(state.mounted).toBe(true)
    expect(state.visible).toBe(false)
  })

  test("does not mount before the content has ever overflowed", () => {
    expect(resolveThumbState({ ...base, visibility: "hover", everOverflowed: false, overflowing: false }).mounted).toBe(
      false,
    )
  })

  test("shows on hover only for the hover mode", () => {
    expect(resolveThumbState({ ...base, visibility: "hover", hovered: true }).visible).toBe(true)
    expect(resolveThumbState({ ...base, visibility: "scroll", hovered: true }).visible).toBe(false)
  })

  test("shows while scrolling or dragging regardless of hover", () => {
    expect(resolveThumbState({ ...base, visibility: "scroll", scrolling: true }).visible).toBe(true)
    expect(resolveThumbState({ ...base, visibility: "scroll", dragging: true }).visible).toBe(true)
  })

  test("stays hidden when there is nothing to scroll", () => {
    expect(resolveThumbState({ ...base, visibility: "hover", overflowing: false, hovered: true }).visible).toBe(false)
  })
})
