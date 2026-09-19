import { createEffect, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { createEventListener } from "@solid-primitives/event-listener"
import { createResizeObserver } from "@solid-primitives/resize-observer"

export interface AutoScrollOptions {
  working: () => boolean
  onUserInteracted?: () => void
  overflowAnchor?: "none" | "auto" | "dynamic"
  bottomThreshold?: number
  /**
   * Stand down while content is growing because the reader asked it to — expanding a
   * collapsed card, say. Following the bottom through a resize like that scrolls the very
   * thing they just opened out of view, and unlike a stream it is not new content arriving,
   * so there is nothing to follow.
   */
  suppress?: () => boolean
}

export function createAutoScroll(options: AutoScrollOptions) {
  let settling = false
  let settleTimer: ReturnType<typeof setTimeout> | undefined
  let autoTimer: ReturnType<typeof setTimeout> | undefined
  let auto: { top: number; time: number } | undefined
  /** Whether a follow was turned away by `suppress` and has not been reconciled yet. */
  let suppressed = false

  const threshold = () => options.bottomThreshold ?? 10

  const [store, setStore] = createStore({
    contentRef: undefined as HTMLElement | undefined,
    scrollRef: undefined as HTMLElement | undefined,
    userScrolled: false,
  })

  const active = () => options.working() || settling

  const distanceFromBottom = (el: HTMLElement) => {
    return el.scrollHeight - el.clientHeight - el.scrollTop
  }

  const canScroll = (el: HTMLElement) => {
    return el.scrollHeight - el.clientHeight > 1
  }

  /**
   * When the reader last asked, with an actual input, to move *up* the transcript.
   *
   * A detach has to survive whatever lands in the moments after it. Growing content, the
   * prompt dock resizing and the virtualiser pinning its last row all put the viewport back
   * at the end, and each one arrives here as a plain scroll event that looks exactly like the
   * reader coming back down — which used to re-arm the follow and take them to the bottom a
   * frame after they scrolled away from it. Inside this window, only an input is believed.
   *
   * Only upward input counts, and downward input clears it. A reader nudging *down* is headed
   * where the follow would put them anyway, so treating that as a detach would drop the follow
   * mid-stream.
   */
  let inputUpAt = 0
  const inputUpWindowMs = 300
  const inputUp = () => inputUpAt > 0 && Date.now() - inputUpAt < inputUpWindowMs
  const markInputUp = () => {
    inputUpAt = Date.now()
  }
  const clearInputUp = () => {
    inputUpAt = 0
  }

  /** `deltaMode` is lines or pages on some platforms; compare against `scrollTop` in pixels. */
  const wheelPixels = (e: WheelEvent, el: HTMLElement) => {
    if (e.deltaMode === 1) return e.deltaY * 40
    if (e.deltaMode === 2) return e.deltaY * el.clientHeight
    return e.deltaY
  }

  /**
   * Whether a nested scrollable absorbs an upward `delta` itself. Tool output, diffs and
   * terminal cards opt into their own scrolling with `data-scrollable`, and a gesture one of
   * them consumes is not the reader leaving the follow. Once such a region is pinned at its
   * own top, though, the browser chains the rest to the root — and that part *is* the reader
   * leaving. Missing that case is what made a scroll-up over a tool card snap straight back.
   */
  const nestedAbsorbsUp = (target: EventTarget | null, delta: number) => {
    const el = store.scrollRef
    const current = target instanceof Element ? target : undefined
    const nested = current?.closest("[data-scrollable]")
    if (!nested || nested === el || !(nested instanceof HTMLElement)) return false
    if (!canScroll(nested)) return false
    return nested.scrollTop + delta > 0
  }

  // Browsers can dispatch scroll events asynchronously. If new content arrives
  // between us calling `scrollTo()` and the subsequent `scroll` event firing,
  // the handler can see a non-zero `distanceFromBottom` and incorrectly assume
  // the user scrolled.
  const markAuto = (el: HTMLElement) => {
    auto = {
      top: Math.max(0, el.scrollHeight - el.clientHeight),
      time: Date.now(),
    }

    if (autoTimer) clearTimeout(autoTimer)
    autoTimer = setTimeout(() => {
      auto = undefined
      autoTimer = undefined
    }, 1500)
  }

  const isAuto = (el: HTMLElement) => {
    const a = auto
    if (!a) return false

    if (Date.now() - a.time > 1500) {
      auto = undefined
      return false
    }

    return Math.abs(el.scrollTop - a.top) < 2
  }

  const scrollToBottomNow = (behavior: ScrollBehavior) => {
    const el = store.scrollRef
    if (!el) return
    markAuto(el)
    if (behavior === "smooth") {
      el.scrollTo({ top: el.scrollHeight, behavior })
      return
    }

    // `scrollTop` assignment bypasses any CSS `scroll-behavior: smooth`.
    el.scrollTop = el.scrollHeight
  }

  const scrollToBottom = (force: boolean) => {
    if (!force && !active()) return

    const el = store.scrollRef

    // Every path that follows the bottom on its own initiative goes through here — the
    // content observer, and the re-follow `handleScroll` does after one of our own writes.
    // A forced call is the reader asking to be taken to the end, so it still goes through.
    if (!force && options.suppress?.()) {
      suppressed = true
      return
    }

    if (suppressed) {
      suppressed = false
      // The card the reader expanded pushed the end out of reach while we were standing
      // down. Snapping there now would be the same yank, just late — so treat it the way a
      // wheel-up is treated: they are reading, not falling behind. Scrolling back down (or
      // the jump-to-latest button) re-arms the follow through the usual path.
      if (!force && el && canScroll(el) && distanceFromBottom(el) >= threshold()) {
        stop()
        return
      }
    }

    if (force && store.userScrolled) {
      setStore("userScrolled", false)
    }

    if (!el) return

    if (!force && store.userScrolled) return

    const distance = distanceFromBottom(el)
    if (distance < 2) {
      markAuto(el)
      return
    }

    // For auto-following content we prefer immediate updates to avoid
    // visible "catch up" animations while content is still settling.
    scrollToBottomNow("auto")
  }

  let lastScrollTop = 0

  const stop = () => {
    const el = store.scrollRef
    if (!el) return
    if (store.userScrolled) return

    setStore("userScrolled", true)
    options.onUserInteracted?.()
  }

  const handleWheel = (e: WheelEvent) => {
    const el = store.scrollRef
    if (!el) return
    if (e.deltaY >= 0) {
      // Heading back towards the end supersedes any earlier scroll-up, so the follow can
      // re-arm as soon as they reach it.
      if (e.deltaY > 0) clearInputUp()
      return
    }
    if (nestedAbsorbsUp(e.target, wheelPixels(e, el))) return
    markInputUp()
    stop()
  }

  let touchAt: number | undefined

  const handleTouchStart = (e: TouchEvent) => {
    touchAt = e.touches[0]?.clientY
  }

  const handleTouchEnd = () => {
    touchAt = undefined
  }

  const handleTouchMove = (e: TouchEvent) => {
    const next = e.touches[0]?.clientY
    const previous = touchAt
    touchAt = next
    if (next === undefined || previous === undefined) return

    // Positive means the content travels up, i.e. scrolling down.
    const delta = previous - next
    if (delta >= 0) {
      if (delta > 0) clearInputUp()
      return
    }
    if (nestedAbsorbsUp(e.target, delta)) return
    markInputUp()
    stop()
  }

  const upKeys = new Set(["ArrowUp", "PageUp", "Home"])
  const downKeys = new Set(["ArrowDown", "PageDown", "End", " ", "Spacebar"])

  const handleKeyDown = (e: KeyboardEvent) => {
    const up = upKeys.has(e.key)
    if (!up && !downKeys.has(e.key)) return

    const target = e.target instanceof Element ? e.target : undefined
    // Caret movement inside a field is not transcript movement.
    if (target?.closest("input, textarea, select, [contenteditable]")) return

    if (!up) {
      clearInputUp()
      return
    }

    const el = store.scrollRef
    const nested = target?.closest("[data-scrollable]")
    if (el && nested && nested !== el && nested instanceof HTMLElement && nested.scrollTop > 0) return
    markInputUp()
    stop()
  }

  const handleScroll = () => {
    const el = store.scrollRef
    if (!el) return

    const currentScrollTop = el.scrollTop
    const isScrollingDown = currentScrollTop > lastScrollTop
    const movedUp = currentScrollTop < lastScrollTop - 1
    lastScrollTop = currentScrollTop

    if (distanceFromBottom(el) < threshold()) {
      // Sitting at the end is the reader saying this is where they want to be, so a follow
      // we turned away earlier no longer counts against them.
      suppressed = false

      // Leaving the end by a few pixels is still leaving it. The band is here so content
      // settling at the bottom is not mistaken for a reader, not to swallow a real scroll —
      // so a small movement that a real input asked for detaches like any other.
      if (movedUp && inputUp()) {
        stop()
        return
      }

      // Only the reader coming back down re-arms the follow. Everything else that returns the
      // viewport to the end on our behalf — an anchor correction, the prompt dock resizing,
      // the virtualiser pinning the last row — arrives here looking exactly like a scroll
      // down, and would otherwise cancel the detach they just asked for.
      if (store.userScrolled && isScrollingDown && !inputUp()) {
        setStore("userScrolled", false)
      }
      return
    }

    // Ignore scroll events triggered by our own scrollToBottom calls.
    if (!store.userScrolled && isAuto(el)) {
      scrollToBottom(false)
      return
    }

    stop()
  }

  const handleInteraction = (e: MouseEvent) => {
    if (!active()) return
    const selection = window.getSelection()
    if (selection && selection.toString().length > 0) {
      stop()
      return
    }
    const target = e.target as HTMLElement
    if (
      target?.closest?.(
        'button, a, [role="button"], [data-slot="collapsible-trigger"], [data-component="context-tool-group-trigger"]',
      )
    ) {
      stop()
    }
  }

  const updateOverflowAnchor = (el: HTMLElement) => {
    const mode = options.overflowAnchor ?? "dynamic"

    if (mode === "none") {
      el.style.overflowAnchor = "none"
      return
    }

    if (mode === "auto") {
      el.style.overflowAnchor = "auto"
      return
    }

    el.style.overflowAnchor = store.userScrolled ? "auto" : "none"
  }

  createResizeObserver(
    () => store.contentRef,
    () => {
      if (!active()) return
      if (store.userScrolled) return

      // ResizeObserver fires after layout, before paint.
      // Keep the bottom locked in the same frame to avoid visible
      // "jump up then catch up" artifacts while streaming content.
      scrollToBottom(false)
    },
  )

  createEffect(
    on(options.working, (working: boolean) => {
      settling = false
      if (settleTimer) clearTimeout(settleTimer)
      settleTimer = undefined

      if (working) {
        if (!store.userScrolled) scrollToBottom(true)
        return
      }

      settling = true
      settleTimer = setTimeout(() => {
        settling = false
      }, 300)
    }),
  )

  createEffect(() => {
    // Track `userScrolled` even before `scrollRef` is attached, so we can
    // update overflow anchoring once the element exists.
    store.userScrolled
    const el = store.scrollRef
    if (!el) return
    updateOverflowAnchor(el)
  })

  // The hook binds these itself so both consumers get the same detach behaviour without
  // having to wire it, but they are returned as well: a scroll root that already owns these
  // events can route them through here explicitly, and it is the only way to exercise them
  // where Solid effects do not run.
  createEventListener(() => store.scrollRef, "wheel", handleWheel, { passive: true })
  createEventListener(() => store.scrollRef, "touchstart", handleTouchStart, { passive: true })
  createEventListener(() => store.scrollRef, "touchmove", handleTouchMove, { passive: true })
  createEventListener(() => store.scrollRef, "touchend", handleTouchEnd, { passive: true })
  createEventListener(() => store.scrollRef, "touchcancel", handleTouchEnd, { passive: true })
  createEventListener(() => store.scrollRef, "keydown", handleKeyDown)

  onCleanup(() => {
    if (settleTimer) clearTimeout(settleTimer)
    if (autoTimer) clearTimeout(autoTimer)
  })

  return {
    scrollRef: (el: HTMLElement | undefined) => setStore("scrollRef", el),
    contentRef: (el: HTMLElement | undefined) => setStore("contentRef", el),
    handleScroll,
    handleInteraction,
    handleWheel,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handleKeyDown,
    pause: stop,
    resume: () => {
      // Asking for the latest overrides a scroll-up still inside its window, or the forced
      // follow below would be turned away by it.
      clearInputUp()
      if (store.userScrolled) setStore("userScrolled", false)
      scrollToBottom(true)
    },
    scrollToBottom: () => scrollToBottom(false),
    forceScrollToBottom: () => {
      clearInputUp()
      scrollToBottom(true)
    },
    userScrolled: () => store.userScrolled,
  }
}
