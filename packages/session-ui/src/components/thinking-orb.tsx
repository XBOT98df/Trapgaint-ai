import { type JSX } from "solid-js"
import "./thinking-orb.css"

// Kept broad and local so callers pass the same strings as before; the CSS orb
// treats them as decorative and doesn't branch on the specific state/theme.
export type OrbState = string
export type OrbSize = number
export type OrbTheme = "auto" | "dark" | "light"

// A pure-CSS thinking orb. It used to mount the `thinking-orbs` React/canvas
// component into its own React root inside this Solid host, which never painted
// on Windows. CSS renders the same on every platform with no framework bridge.
export function SolidThinkingOrb(props: {
  state?: OrbState
  size?: OrbSize
  theme?: OrbTheme
  speed?: number
  paused?: boolean
}) {
  const size = () => props.size ?? 20
  const style = (): JSX.CSSProperties => ({
    width: `${size()}px`,
    height: `${size()}px`,
    "--orb-speed": String(props.speed ?? 1),
  })

  return (
    <div
      data-component="thinking-orb"
      data-paused={props.paused ? "true" : undefined}
      class="inline-flex items-center justify-center shrink-0"
      style={style()}
      aria-hidden="true"
    >
      <span class="thinking-orb-ring" />
      <span class="thinking-orb-ring thinking-orb-ring--delayed" />
      <span class="thinking-orb-core" />
    </div>
  )
}
