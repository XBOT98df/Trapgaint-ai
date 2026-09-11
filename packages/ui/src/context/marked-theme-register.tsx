import { registerCustomTheme } from "@pierre/diffs"
import { TrapGaintTheme } from "./marked-theme"

let registered = false

export function registerTrapGaintTheme() {
  if (registered) return
  registered = true
  registerCustomTheme("TrapGaint", () => Promise.resolve(TrapGaintTheme))
}
