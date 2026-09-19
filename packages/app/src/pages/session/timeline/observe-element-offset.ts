import { observeElementOffset, observeElementRect, type Virtualizer } from "@tanstack/solid-virtual"

/* Core reads the scroll element's window exactly once — in the single `_willUpdate` that first
   sees a non-null `getScrollElement()` — as `scrollElement.ownerDocument.defaultView`, and never
   again (the branch that assigns it is gated on the scrollElement identity changing, which it does
   not after mount). Solid builds this timeline by cloning its scroll container from a <template>,
   and a node cloned from `<template>.content` belongs to an inert template-owner document until it
   is inserted into the live tree: that document has neither a `defaultView` nor a `<body>`. When
   `_willUpdate` runs inside that window — a real race under load and route transitions —
   `targetWindow` latches null, core's `observeElementRect`/`observeElementOffset` both bail on the
   null window (delivering nothing, observing nothing), and nothing ever retries. `scrollRect` stays
   `initialRect {0,0}` → `getSize() === 0` → `calculateRange` returns an empty range → the list
   renders zero rows: the black screen on long transcripts. `scrollOffset` likewise stays pinned at
   `initialOffset()`.

   Both wrappers below refuse to give up on a null window. They attempt core's observation
   immediately (the common case, where the element already has a window); if it did not attach, they
   poll animation frames until the element is adopted into a document with a live window, then
   populate `instance.targetWindow`, attach core's observation, and deliver the element's real
   size/offset. A missed initial measurement self-heals within a few frames instead of leaving a
   permanent blank. They only ever deliver a value the element actually has, so they can neither
   invent a size nor fight a legitimate one. */

// A window we can schedule frames on even before core's `targetWindow` settles: prefer the
// element's own view, else the global (the window in a browser) so recovery runs while the element
// is momentarily view-less.
function resolveFrameWindow(element: Element): (Window & typeof globalThis) | null {
  const view = element.ownerDocument?.defaultView
  if (view) return view
  return typeof globalThis !== "undefined" && "requestAnimationFrame" in globalThis
    ? (globalThis as unknown as Window & typeof globalThis)
    : null
}

// Populate core's `targetWindow` from the live element when core latched it null, so re-invoking
// core's observers attaches them against the real window.
function ensureTargetWindow(instance: { targetWindow: (Window & typeof globalThis) | null }, element: Element) {
  if (!instance.targetWindow) {
    const view = element.ownerDocument?.defaultView
    if (view) instance.targetWindow = view
  }
  return instance.targetWindow
}

// Run `attempt` now; if it reports "not ready yet" (false), retry on animation frames until it
// succeeds or a backstop deadline passes (so a permanently view-less/detached host cannot spin
// forever). Returns a canceller for teardown.
function bootstrapAttach(element: Element, attempt: () => boolean) {
  if (attempt()) return () => {}
  const now = () => (typeof performance !== "undefined" ? performance.now() : 0)
  const deadline = now() + 5000
  let frame: number | undefined
  let cancelled = false
  const schedule = (fn: () => void) => {
    const win = resolveFrameWindow(element)
    if (win) frame = win.requestAnimationFrame(fn)
    else queueMicrotask(fn)
  }
  const tick = () => {
    frame = undefined
    if (cancelled) return
    if (attempt() || now() >= deadline) return
    schedule(tick)
  }
  schedule(tick)
  return () => {
    cancelled = true
    const win = resolveFrameWindow(element)
    if (frame !== undefined && win) win.cancelAnimationFrame(frame)
  }
}

export function mutationNodesContainElement(nodes: Iterable<Node>, element: Element) {
  return [...nodes].some((node) => node === element || node.contains(element))
}

export function observeElementOffsetReconnectAware<TScrollElement extends Element, TItemElement extends Element>(
  instance: Virtualizer<TScrollElement, TItemElement>,
  callback: (offset: number, isScrolling: boolean) => void,
) {
  let active = true
  const deliver = (offset: number, isScrolling: boolean) => {
    if (!active) return
    callback(offset, isScrolling)
  }
  const element = instance.scrollElement
  if (!element)
    return () => {
      active = false
    }

  // Attach core's scroll observation up front; a defined return means it attached (the element had
  // a window), undefined means the window was missing and `start()` must re-attach once it appears.
  let coreCleanup = observeElementOffset(instance, deliver)

  const readOffset = () =>
    instance.options.horizontal ? element.scrollLeft * (instance.options.isRtl ? -1 : 1) : element.scrollTop

  let frame: number | undefined
  let observer: MutationObserver | undefined
  let started = false

  const start = () => {
    if (!active || started) return true
    const targetWindow = ensureTargetWindow(instance, element)
    const root = element.closest("main") ?? element.ownerDocument.body
    if (!targetWindow || !root) return false
    started = true
    // Core skipped its scroll listener when the window was absent at first attach; wire it up now
    // and seed the offset, since core delivers none on attach and the element may already be
    // scrolled (a bottom anchor, a restored session).
    if (coreCleanup === undefined) {
      coreCleanup = observeElementOffset(instance, deliver)
      if (element.isConnected) {
        const offset = readOffset()
        if (instance.scrollOffset === null || Math.abs(offset - instance.scrollOffset) > 1) deliver(offset, false)
      }
    }

    let removed = false
    const clearCheck = () => {
      if (frame === undefined) return
      targetWindow.cancelAnimationFrame(frame)
      frame = undefined
    }
    const startCheck = () => {
      clearCheck()
      const deadline = targetWindow.performance.now() + instance.options.isScrollingResetDelay
      let framesAfterDeadline = 0
      const check = (time: number) => {
        frame = undefined
        if (element.isConnected) {
          const offset = readOffset()
          if (instance.scrollOffset === null || Math.abs(offset - instance.scrollOffset) > 1) deliver(offset, false)
        }
        if (time >= deadline) framesAfterDeadline += 1
        if (framesAfterDeadline >= 2) return
        frame = targetWindow.requestAnimationFrame(check)
      }
      frame = targetWindow.requestAnimationFrame(check)
    }
    observer = new targetWindow.MutationObserver((records) => {
      if (!active) return
      records.forEach((record) => {
        if (record.target === element || element.contains(record.target)) return
        if (mutationNodesContainElement(record.removedNodes, element)) {
          removed = true
          clearCheck()
        }
        if (!removed || !element.isConnected || !mutationNodesContainElement(record.addedNodes, element)) return
        removed = false
        startCheck()
      })
    })
    observer.observe(root, { childList: true, subtree: true })
    return true
  }

  const cancelBootstrap = bootstrapAttach(element, start)

  return () => {
    active = false
    cancelBootstrap()
    observer?.disconnect()
    if (frame !== undefined) {
      resolveFrameWindow(element)?.cancelAnimationFrame(frame)
      frame = undefined
    }
    coreCleanup?.()
  }
}

export function observeElementRectReconnectAware<TScrollElement extends Element, TItemElement extends Element>(
  instance: Virtualizer<TScrollElement, TItemElement>,
  callback: (rect: { width: number; height: number }) => void,
) {
  let active = true
  const deliver = (rect: { width: number; height: number }) => {
    if (active) callback(rect)
  }
  const element = instance.scrollElement as HTMLElement | null
  if (!element)
    return () => {
      active = false
    }

  let coreCleanup = observeElementRect(instance, deliver)

  const horizontal = instance.options.horizontal
  const measuredAxis = (rect: { width: number; height: number } | null | undefined) =>
    rect ? (horizontal ? rect.width : rect.height) : 0
  const readRect = () => ({ width: Math.round(element.offsetWidth), height: Math.round(element.offsetHeight) })

  let frame: number | undefined
  let observer: MutationObserver | undefined
  let started = false

  const start = () => {
    if (!active || started) return true
    const targetWindow = ensureTargetWindow(instance, element)
    const root = element.closest("main") ?? element.ownerDocument.body
    if (!targetWindow || !root) return false
    started = true
    // Core skipped its ResizeObserver and initial delivery when the window was absent; attach now
    // so the real size lands and steady-state resizes are observed from here on.
    if (coreCleanup === undefined) coreCleanup = observeElementRect(instance, deliver)

    const clearSettle = () => {
      if (frame === undefined) return
      targetWindow.cancelAnimationFrame(frame)
      frame = undefined
    }
    const startSettle = () => {
      clearSettle()
      const deadline = targetWindow.performance.now() + 2000
      let stableFrames = 0
      const settle = (time: number) => {
        frame = undefined
        if (!element.isConnected) return
        const rect = readRect()
        const size = measuredAxis(rect)
        const scrollRect = (instance as unknown as { scrollRect: { width: number; height: number } | null }).scrollRect
        if (size > 0 && size !== measuredAxis(scrollRect)) deliver(rect)
        const known = measuredAxis(
          (instance as unknown as { scrollRect: { width: number; height: number } | null }).scrollRect,
        )
        stableFrames = size > 0 && known === size ? stableFrames + 1 : 0
        if (stableFrames >= 2) return
        if (time >= deadline) return
        frame = targetWindow.requestAnimationFrame(settle)
      }
      frame = targetWindow.requestAnimationFrame(settle)
    }
    startSettle()

    let removed = false
    observer = new targetWindow.MutationObserver((records) => {
      if (!active) return
      records.forEach((record) => {
        if (record.target === element || element.contains(record.target)) return
        if (mutationNodesContainElement(record.removedNodes, element)) {
          removed = true
          clearSettle()
        }
        if (!removed || !element.isConnected || !mutationNodesContainElement(record.addedNodes, element)) return
        removed = false
        startSettle()
      })
    })
    observer.observe(root, { childList: true, subtree: true })
    return true
  }

  const cancelBootstrap = bootstrapAttach(element, start)

  return () => {
    active = false
    cancelBootstrap()
    observer?.disconnect()
    if (frame !== undefined) {
      resolveFrameWindow(element)?.cancelAnimationFrame(frame)
      frame = undefined
    }
    coreCleanup?.()
  }
}
