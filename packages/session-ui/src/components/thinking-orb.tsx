import { createEffect, onCleanup } from "solid-js"
import { MODE_DRAWS, resolvePreset, type OrbSize, type OrbState, type OrbTheme } from "thinking-orbs"

// Renders the exact `thinking-orbs` visuals, but WITHOUT the library's React
// component. The React version mounted its own React root inside this Solid host
// (createRoot + <canvas>), and that cross-framework bridge failed to paint in the
// packaged desktop build (notably on Windows) even though it worked in dev.
//
// The library also exports the pure drawing primitives it uses internally
// (`resolvePreset` + `MODE_DRAWS`), so we drive the same per-frame painter on a
// canvas we own in Solid. Identical orb, no React, so it renders the same
// everywhere dev and packaged.
export function SolidThinkingOrb(props: {
  state?: OrbState
  size?: OrbSize
  theme?: OrbTheme
  speed?: number
  paused?: boolean
}) {
  let canvas!: HTMLCanvasElement

  createEffect(() => {
    const el = canvas
    if (!el) return
    // Read every prop here so the effect re-runs when any changes.
    const state: OrbState = props.state ?? "working"
    const size: OrbSize = props.size ?? 20
    const speedMul = props.speed ?? 1
    const paused = props.paused ?? false
    // Default to dark ink (light particles) since the app UI is dark-themed;
    // this matches the previous `theme ?? "dark"`.
    const dark = props.theme !== "light"

    const dpr = Math.min(2, (typeof devicePixelRatio !== "undefined" && devicePixelRatio) || 1)
    el.width = Math.round(size * dpr)
    el.height = Math.round(size * dpr)
    const ctx = el.getContext("2d")
    if (!ctx) return

    const { mode, speed, opts } = resolvePreset(state, size)
    const draw = MODE_DRAWS[mode]
    if (!draw) return
    const rate = speed * speedMul

    const paint = (t: number) => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, size, size)
      draw(ctx, size, t, dark, opts)
    }

    // Always paint a static frame first, so the orb is visible immediately (and
    // stays visible when paused or when the tab is hidden).
    paint(0.6)

    // Honor reduced motion: keep the static frame, skip the animation loop.
    const reduceMotion = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches
    if (paused || reduceMotion) return

    let raf = 0
    let running = false
    const loop = () => {
      paint((performance.now() / 1000) * rate)
      if (running) raf = requestAnimationFrame(loop)
    }
    const start = () => {
      if (running) return
      running = true
      raf = requestAnimationFrame(loop)
    }
    const stop = () => {
      running = false
      cancelAnimationFrame(raf)
    }

    const onVisibility = () => (document.visibilityState === "hidden" ? stop() : start())
    document.addEventListener("visibilitychange", onVisibility)
    if (document.visibilityState !== "hidden") start()

    onCleanup(() => {
      stop()
      document.removeEventListener("visibilitychange", onVisibility)
    })
  })

  // Decorative: the adjacent status text already announces the thinking state.
  return (
    <canvas
      ref={canvas}
      data-component="thinking-orb"
      data-theme="dark"
      class="inline-block shrink-0"
      style={{ width: `${props.size ?? 20}px`, height: `${props.size ?? 20}px`, display: "block" }}
      aria-hidden="true"
    />
  )
}
