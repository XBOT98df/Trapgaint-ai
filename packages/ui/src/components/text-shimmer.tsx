import { createEffect, createMemo, createSignal, on, onCleanup, onMount, type ValidComponent } from "solid-js"
import { Dynamic, Show } from "solid-js/web"

export const TextShimmer = <T extends ValidComponent = "span">(props: {
  text: string
  class?: string
  as?: T
  active?: boolean
  offset?: number
}) => {
  const active = createMemo(() => props.active ?? true)
  const offset = createMemo(() => props.offset ?? 0)
  const swap = 220
  // A read that returns in 200ms would otherwise light up and go dark inside a
  // third of a sweep — a flicker, not a lit line. The band is held for half a
  // pass past the call finishing so every row reads the same whatever it cost.
  const hold = 700
  const [live, setLive] = createSignal(active())
  const [run, setRun] = createSignal(active())
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  let runTimer: ReturnType<typeof setTimeout> | undefined
  let liveSince = active() ? Date.now() : 0

  createEffect(() => {
    if (holdTimer) {
      clearTimeout(holdTimer)
      holdTimer = undefined
    }

    if (active()) {
      liveSince = Date.now()
      setLive(true)
      return
    }

    const remaining = Math.max(0, hold - (Date.now() - liveSince))
    holdTimer = setTimeout(() => {
      holdTimer = undefined
      setLive(false)
    }, remaining)
  })

  // The sweep keeps turning for the length of the colour fade, so the highlight
  // slides off the word instead of freezing on it as the line settles.
  createEffect(() => {
    if (runTimer) {
      clearTimeout(runTimer)
      runTimer = undefined
    }

    if (live()) {
      setRun(true)
      return
    }

    runTimer = setTimeout(() => {
      runTimer = undefined
      setRun(false)
    }, swap)
  })

  // Text transition state for smooth, premium phrase changes
  const [cur, setCur] = createSignal(props.text ?? "")
  const [old, setOld] = createSignal<string | undefined>(undefined)
  const [swapping, setSwapping] = createSignal(false)
  const [width, setWidth] = createSignal<string | undefined>(undefined)

  let inRef: HTMLSpanElement | undefined
  let outRef: HTMLSpanElement | undefined
  let swapTimer: ReturnType<typeof setTimeout> | undefined
  let rafId: number | undefined
  let isMounted = false

  onMount(() => {
    isMounted = true
  })

  createEffect(
    on(
      () => props.text ?? "",
      (next, prev) => {
        if (!isMounted || prev === undefined || prev === "") {
          setCur(next)
          return
        }
        if (next === cur()) return

        if (typeof document !== "undefined" && document.hidden) {
          setCur(next)
          setOld(undefined)
          setWidth(undefined)
          setSwapping(false)
          return
        }

        if (swapTimer) {
          clearTimeout(swapTimer)
          swapTimer = undefined
        }
        if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(rafId)
          rafId = undefined
        }

        const prevWidth = inRef?.offsetWidth ?? 0
        setOld(cur())
        setCur(next)
        setSwapping(true)

        if (prevWidth > 0) {
          setWidth(`${prevWidth}px`)
        }

        if (typeof requestAnimationFrame === "function") {
          rafId = requestAnimationFrame(() => {
            void inRef?.offsetWidth
            const nextWidth = inRef?.offsetWidth ?? 0
            if (nextWidth > 0) {
              setWidth(`${nextWidth}px`)
            }
            setSwapping(false)
            rafId = undefined
          })
        } else {
          setSwapping(false)
        }

        swapTimer = setTimeout(() => {
          setOld(undefined)
          setWidth(undefined)
          swapTimer = undefined
        }, 420)
      },
    ),
  )

  onCleanup(() => {
    if (holdTimer) clearTimeout(holdTimer)
    if (runTimer) clearTimeout(runTimer)
    if (swapTimer) clearTimeout(swapTimer)
    if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId)
    }
  })

  return (
    <Dynamic
      component={props.as ?? "span"}
      data-component="text-shimmer"
      data-active={live() ? "true" : "false"}
      data-swapping={swapping() ? "true" : "false"}
      class={props.class}
      aria-label={cur()}
      style={{
        "--text-shimmer-swap": `${swap}ms`,
        "--text-shimmer-index": `${offset()}`,
        ...(width() ? { width: width() } : {}),
      }}
    >
      <span data-slot="text-shimmer-track">
        <span data-slot="text-shimmer-item" data-state="entering" ref={inRef}>
          <span data-slot="text-shimmer-char">
            <span data-slot="text-shimmer-char-base" aria-hidden="true">
              {cur()}
            </span>
            <span data-slot="text-shimmer-char-shimmer" data-run={run() ? "true" : "false"} aria-hidden="true">
              {cur()}
            </span>
          </span>
        </span>
        <Show when={old()}>
          <span data-slot="text-shimmer-item" data-state="leaving" ref={outRef}>
            <span data-slot="text-shimmer-char">
              <span data-slot="text-shimmer-char-base" aria-hidden="true">
                {old()}
              </span>
              <span data-slot="text-shimmer-char-shimmer" data-run={run() ? "true" : "false"} aria-hidden="true">
                {old()}
              </span>
            </span>
          </span>
        </Show>
      </span>
    </Dynamic>
  )
}
