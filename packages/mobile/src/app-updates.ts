import type { PluginListenerHandle } from "@capacitor/core"
import type { UpdaterPlatform, UpdaterState } from "@trapgaint-ai/app"
import { createSignal } from "solid-js"

const assetName = "trapgaint-android-arm64.apk"
const downloads = "https://github.com/XBOT98df/Trapgaint-updates/releases/download/"
const stable = /^(?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2}$/

type Update = { version: string; size: number; sha256: string }

export type AppUpdatesPlugin = {
  check(): Promise<{ release: unknown }>
  download(update: Update): Promise<void>
  addListener(event: "progress", listener: (event: { percent: number }) => void): Promise<PluginListenerHandle>
  install(update: { version: string }): Promise<{ status: "opened" | "permission" }>
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** A desktop-only release is valid. An APK with missing integrity data is a failed check. */
export function parseAndroidUpdate(release: unknown, installed: string): Update | undefined {
  if (
    !record(release) ||
    typeof release.draft !== "boolean" ||
    typeof release.prerelease !== "boolean" ||
    typeof release.tag_name !== "string" ||
    !Array.isArray(release.assets) ||
    !stable.test(installed)
  )
    throw new Error("CHECK_FAILED")
  if (release.draft || release.prerelease) return
  const version = release.tag_name.slice(1)
  if (!release.tag_name.startsWith("v") || !stable.test(version)) throw new Error("CHECK_FAILED")
  const current = installed.split(".").map(Number)
  const difference = version
    .split(".")
    .map((part, index) => Number(part) - current[index])
    .find(Boolean)
  if (!difference || difference < 0) return

  const assets = release.assets.filter((asset: unknown) => {
    if (!record(asset) || typeof asset.name !== "string") throw new Error("CHECK_FAILED")
    return asset.name === assetName
  })
  if (!assets.length) return
  const apk: unknown = assets[0]
  if (
    assets.length !== 1 ||
    !record(apk) ||
    apk.state !== "uploaded" ||
    apk.browser_download_url !== downloads + release.tag_name + "/" + assetName ||
    typeof apk.size !== "number" ||
    !Number.isInteger(apk.size) ||
    apk.size <= 0 ||
    apk.size > 512 * 1024 * 1024 ||
    typeof apk.digest !== "string" ||
    !/^sha256:[0-9a-f]{64}$/.test(apk.digest)
  )
    throw new Error("CHECK_FAILED")
  return { version, size: apk.size, sha256: apk.digest.slice(7) }
}

export function createAppUpdater(host: AppUpdatesPlugin, installed: string): UpdaterPlatform {
  const [state, setState] = createSignal<UpdaterState>({ status: "idle" })
  let update: Update | undefined

  async function download(next: Update) {
    setState({ status: "downloading", version: next.version, percent: 0 })
    const listener = await host.addListener("progress", (event) => {
      const current = state()
      if (update !== next || current.status !== "downloading") return
      const percent = event?.percent
      if (!Number.isInteger(percent) || percent <= (current.percent ?? 0) || percent > 100) return
      setState({ ...current, percent })
    })
    try {
      await host.download(next)
    } finally {
      await listener.remove().catch(() => undefined)
    }
    setState({ status: "ready", version: next.version })
  }

  return {
    state,
    async check() {
      const current = state()
      if (current.status !== "idle" && current.status !== "up-to-date" && current.status !== "error") return current
      setState({ status: "checking" })
      try {
        update = parseAndroidUpdate((await host.check()).release, installed)
        if (!update) return setState({ status: "up-to-date" })
        return setState({ status: "available", version: update.version })
      } catch {
        return setState({ status: "error", message: "CHECK_FAILED" })
      }
    },
    async install() {
      const current = state()
      if (!update || (current.status !== "available" && current.status !== "ready")) return
      try {
        if (current.status === "available") {
          await download(update)
          return
        }
        setState({ status: "installing", version: current.version })
        const result = await host.install({ version: current.version })
        if (result.status !== "permission" && result.status !== "opened") throw new Error("INSTALL_FAILED")
        // Android can resume the app after permission denial or installer cancellation.
        setState(current)
        if (result.status === "opened") return
      } catch (error) {
        update = undefined
        const fallback = current.status === "available" ? "DOWNLOAD_FAILED" : "INSTALL_FAILED"
        const message = record(error) && error.code === "VERIFY_FAILED" ? "VERIFY_FAILED" : fallback
        setState({ status: "error", message })
        return
      }
      throw new Error("PERMISSION_REQUIRED")
    },
  }
}

export function createForegroundCheck(updater: UpdaterPlatform) {
  let last: number | undefined
  return (now = Date.now()) => {
    if (last !== undefined && now >= last && now - last < 6 * 60 * 60 * 1000) return
    last = now
    return updater.check()
  }
}
