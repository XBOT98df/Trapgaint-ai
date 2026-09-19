import type { DesktopPreferencePatch } from "../preload/types"

const preferenceNames = ["launchAtLogin", "alwaysOnTop", "preventSleep"] as const

export function readDesktopPreferences(value: unknown): DesktopPreferencePatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return Object.fromEntries(
    Object.entries(value).filter(
      ([key, entry]) => preferenceNames.some((name) => name === key) && typeof entry === "boolean",
    ),
  )
}

export function requireDesktopPreferencePatch(value: unknown): DesktopPreferencePatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid desktop preference patch")
  }
  if (
    Object.entries(value).some(
      ([key, entry]) => !preferenceNames.some((name) => name === key) || typeof entry !== "boolean",
    )
  ) {
    throw new Error("Invalid desktop preference patch")
  }
  return readDesktopPreferences(value)
}

export function createDisplaySleepBlocker(backend: {
  start(type: "prevent-display-sleep"): number
  stop(id: number): void
  isStarted(id: number): boolean
}) {
  let blocker: number | undefined
  const stop = () => {
    if (blocker === undefined) return
    backend.stop(blocker)
    blocker = undefined
  }
  return {
    setEnabled(enabled: boolean) {
      if (!enabled) return stop()
      if (blocker === undefined || !backend.isStarted(blocker)) {
        blocker = backend.start("prevent-display-sleep")
      }
    },
    stop,
  }
}
