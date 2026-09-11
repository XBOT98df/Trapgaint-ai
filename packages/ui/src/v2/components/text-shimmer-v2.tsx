import { createEffect, createMemo, createSignal, on, onCleanup, onMount, type ValidComponent } from "solid-js"
import { Dynamic, Show } from "solid-js/web"
import "./text-shimmer-v2.css"

export const TextShimmerV2 = <T extends ValidComponent = "span">(props: {
  text: string
  class?: string
  as?: T
  active?: boolean
  offset?: number
}) => {
  const active = createMemo(() => props.active ?? true)
  const offset = createMemo(() => props.offset ?? 0)
  const [run, setRun] = createSignal(active())
  const swap = 220
  let timer: ReturnType<typeof setTimeout> | undefined

  createEffect(() => {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
    }

    if (active()) {
      setRun(true)
      return
    }

    timer = setTimeout(() => {
      timer = undefined
      setRun(false)
    }, swap)
  })

  // Text transition state for smooth, premium phrase changes
  const [cur, setCur] = createSignal(props.text ?? "")
  const [old, setOld] = createSignal<string | undefined>(undefined)
  const [swapping, setSwapping] = createSignal(false)
  const [width, setWidth] = createSignal<string | undefined>(undefined)

  let inRef: HTMLSpanElement | undefined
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
    if (timer) clearTimeout(timer)
    if (swapTimer) clearTimeout(swapTimer)
    if (rafId !== undefined && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafId)
    }
  })

  return (
    <Dynamic
      component={props.as ?? "span"}
      data-component="text-shimmer-v2"
      data-active={active() ? "true" : "false"}
      data-swapping={swapping() ? "true" : "false"}
      class={props.class}
      aria-label={cur()}
      style={{
        "--_swap": `${swap}ms`,
        "--_index": `${offset()}`,
        ...(width() ? { width: width() } : {}),
      }}
    >
      <span data-slot="text-shimmer-v2-track">
        <span data-slot="text-shimmer-v2-item" data-state="entering" ref={inRef}>
          <span data-slot="text-shimmer-v2-char">
            <span data-slot="text-shimmer-v2-base" aria-hidden="true">
              {cur()}
            </span>
            <span data-slot="text-shimmer-v2-shimmer" data-run={run() ? "true" : "false"} aria-hidden="true">
              {cur()}
            </span>
          </span>
        </span>
        <Show when={old()}>
          <span data-slot="text-shimmer-v2-item" data-state="leaving">
            <span data-slot="text-shimmer-v2-char">
              <span data-slot="text-shimmer-v2-base" aria-hidden="true">
                {old()}
              </span>
              <span data-slot="text-shimmer-v2-shimmer" data-run={run() ? "true" : "false"} aria-hidden="true">
                {old()}
              </span>
            </span>
          </span>
        </Show>
      </span>
    </Dynamic>
  )
}
