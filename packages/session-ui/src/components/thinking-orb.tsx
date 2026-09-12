import { createElement } from "react"
import { createRoot } from "react-dom/client"
import { createEffect, onCleanup } from "solid-js"
import { ThinkingOrb, type OrbSize, type OrbState, type OrbTheme } from "thinking-orbs"

// thinking-orbs ships a React canvas component with no framework-agnostic build,
// so it has to be mounted into its own React root inside a Solid host element.
export function SolidThinkingOrb(props: {
  state?: OrbState
  size?: OrbSize
  theme?: OrbTheme
  speed?: number
  paused?: boolean
}) {
  let ref!: HTMLDivElement
  let root: ReturnType<typeof createRoot> | undefined

  createEffect(() => {
    if (!ref) return
    // Solid props are getters, so reading each one here is what re-renders the
    // React tree when a prop changes.
    // Default theme to "dark" since the app UI is dark-themed; on Windows,
    // "auto" falls back to OS light theme if Windows is in light mode,
    // causing invisible black particles to be rendered on dark backgrounds.
    const next = {
      state: props.state,
      size: props.size,
      theme: props.theme ?? "dark",
      speed: props.speed,
      paused: props.paused,
    }
    if (!root) root = createRoot(ref)
    root.render(createElement(ThinkingOrb, next))
  })

  onCleanup(() => {
    const current = root
    if (!current) return
    // React refuses to unmount a root synchronously while it is still rendering,
    // which is exactly when Solid runs cleanup.
    setTimeout(() => current.unmount(), 0)
  })

  // Decorative: the adjacent status text already announces the thinking state.
  return (
    <div
      ref={ref}
      data-component="thinking-orb"
      data-theme="dark"
      class="dark inline-flex items-center justify-center shrink-0"
      style={{ width: `${props.size ?? 20}px`, height: `${props.size ?? 20}px` }}
      aria-hidden="true"
    />
  )
}
