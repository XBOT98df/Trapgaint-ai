import type { UpdaterState } from "@trapgaint-ai/app/updater"

export type { UpdaterState } from "@trapgaint-ai/app/updater"

export type UpdaterReadyRecord = { version: string }
export type UpdaterDownloadProgress = { percent?: number }

export type UpdaterBackend = {
  checkForUpdates(): Promise<{
    isUpdateAvailable: boolean
    updateInfo: { version: string }
    openDownload?: () => Promise<void>
  }>
  downloadUpdate(): Promise<unknown>
  onDownloadProgress?: (listener: (progress: UpdaterDownloadProgress) => void) => () => void
  quitAndInstall(): void
}

function normalizePercent(percent: unknown) {
  if (typeof percent !== "number" || !Number.isFinite(percent)) return
  return Math.max(0, Math.min(100, percent))
}

type UpdaterPersistence = {
  get(): UpdaterReadyRecord | undefined | Promise<UpdaterReadyRecord | undefined>
  set(value: UpdaterReadyRecord): void | Promise<void>
  clear(): void | Promise<void>
}

export function createUpdaterController(input: {
  enabled: boolean
  currentVersion: string
  backend: UpdaterBackend
  persistence: UpdaterPersistence
  stop: () => Promise<void>
  errorMessage?: () => string
  log?: (message: string, data?: object) => void
}) {
  let state: UpdaterState = input.enabled ? { status: "idle" } : { status: "disabled" }
  let pending: Promise<UpdaterState> | undefined
  let openDownload: (() => Promise<void>) | undefined
  const listeners = new Set<(state: UpdaterState) => void>()

  const transition = (next: UpdaterState) => {
    input.log?.("updater state changed", { from: state.status, to: next.status, ...next })
    state = next
    listeners.forEach((listener) => listener(state))
    return state
  }

  const check = () => {
    if (!input.enabled || state.status === "ready" || state.status === "installing") return Promise.resolve(state)
    if (pending) return pending

    pending = (async () => {
      // Keep an offered download visible during background rechecks.
      if (state.status !== "available") transition({ status: "checking" })
      const result = await input.backend.checkForUpdates()
      const version = result.updateInfo.version
      if (!result.isUpdateAvailable || version === input.currentVersion) {
        await input.persistence.clear()
        return transition({ status: "up-to-date" })
      }

      if (result.openDownload) {
        await input.persistence.clear()
        openDownload = result.openDownload
        return transition({ status: "available", version })
      }

      transition({ status: "downloading", version })
      const unsubscribeProgress = input.backend.onDownloadProgress?.((progress) => {
        const percent = normalizePercent(progress.percent)
        if (percent === undefined) return
        if (state.status !== "downloading" || state.version !== version) return
        transition({ status: "downloading", version, percent })
      })
      await input.backend.downloadUpdate().finally(() => unsubscribeProgress?.())
      await input.persistence.set({ version })
      return transition({ status: "ready", version })
    })()
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        input.log?.("update check failed", { message })
        return transition({ status: "error", message: input.errorMessage?.() ?? message })
      })
      .finally(() => {
        pending = undefined
      })
    return pending
  }

  return {
    getState: () => state,
    subscribe(listener: (state: UpdaterState) => void) {
      listeners.add(listener)
      listener(state)
      return () => listeners.delete(listener)
    },
    async start() {
      if (!input.enabled) return state
      const ready = await input.persistence.get()
      if (ready?.version === input.currentVersion) await input.persistence.clear()
      return check()
    },
    check,
    async install() {
      if (state.status === "available" && openDownload) return openDownload()
      if (state.status !== "ready") throw new Error("Update is not ready to install")
      const version = state.version
      transition({ status: "installing", version })
      await input
        .stop()
        .then(() => {
          input.backend.quitAndInstall()
          transition({ status: "ready", version })
        })
        .catch((error) => {
          transition({ status: "ready", version })
          throw error
        })
    },
  }
}

export type UpdaterController = ReturnType<typeof createUpdaterController>
