import { describe, expect, test } from "bun:test"
import {
  createUpdaterController,
  type UpdaterBackend,
  type UpdaterReadyRecord,
  type UpdaterState,
} from "./updater-controller"

function setup(input?: { currentVersion?: string; ready?: UpdaterReadyRecord; enabled?: boolean }) {
  const calls: string[] = []
  const backend: UpdaterBackend = {
    async checkForUpdates() {
      calls.push("check")
      return { isUpdateAvailable: true, updateInfo: { version: "2.0.0" } }
    },
    async downloadUpdate() {
      calls.push("download")
    },
    quitAndInstall() {
      calls.push("install")
    },
  }
  let ready = input?.ready
  const controller = createUpdaterController({
    enabled: input?.enabled ?? true,
    currentVersion: input?.currentVersion ?? "1.0.0",
    backend,
    persistence: {
      get: () => ready,
      set: (value) => {
        ready = value
      },
      clear: () => {
        ready = undefined
      },
    },
    stop: async () => {
      calls.push("stop")
    },
  })
  return { controller, calls, backend, getReady: () => ready }
}

describe("updater controller", () => {
  test("disabled builds never contact GitHub or touch update state", async () => {
    const app = setup({ enabled: false, ready: { version: "1.0.0" } })
    expect(await app.controller.start()).toEqual({ status: "disabled" })
    expect(await app.controller.check()).toEqual({ status: "disabled" })
    await expect(app.controller.install()).rejects.toThrow()
    expect(app.getReady()).toEqual({ version: "1.0.0" })
    expect(app.calls).toEqual([])
  })

  test("opens a manual download only on request, keeping the server and app running", async () => {
    const app = setup({ ready: { version: "1.5.0" } })
    app.backend.checkForUpdates = async () => ({
      isUpdateAvailable: true,
      updateInfo: { version: "2.0.0" },
      openDownload: async () => {
        app.calls.push("browser")
      },
    })

    const available = { status: "available", version: "2.0.0" }
    expect(await app.controller.start()).toEqual(available)
    expect(app.getReady()).toBeUndefined()
    expect(app.calls).toEqual([])
    await app.controller.install()
    expect(app.calls).toEqual(["browser"])
    expect(app.controller.getState()).toEqual(available)

    app.backend.checkForUpdates = async () => ({ isUpdateAvailable: false, updateInfo: { version: "0.9.0" } })
    expect(await app.controller.check()).toEqual({ status: "up-to-date" })
    await expect(app.controller.install()).rejects.toThrow()
    expect(app.calls).toEqual(["browser"])
  })

  test("allows retry after a download failure and removes progress listeners", async () => {
    const app = setup()
    const download = app.backend.downloadUpdate
    app.backend.onDownloadProgress = () => () => app.calls.push("unsubscribe")
    app.backend.downloadUpdate = async () => {
      throw new Error("offline")
    }
    expect(await app.controller.check()).toEqual({ status: "error", message: "offline" })
    expect(app.getReady()).toBeUndefined()
    app.backend.downloadUpdate = download
    expect(await app.controller.check()).toEqual({ status: "ready", version: "2.0.0" })
    expect(app.calls).toEqual(["check", "unsubscribe", "check", "download", "unsubscribe"])
  })

  test("checks, downloads, persists, and publishes one authoritative ready state", async () => {
    const app = setup()
    const states: ReturnType<typeof app.controller.getState>[] = []
    app.controller.subscribe((state) => states.push(state))

    await app.controller.start()

    expect(app.calls).toEqual(["check", "download"])
    expect(app.getReady()).toEqual({ version: "2.0.0" })
    expect(states.map((state) => state.status)).toEqual(["idle", "checking", "downloading", "ready"])
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })

  test("revalidates a persisted target through the updater cache on launch", async () => {
    const app = setup({ ready: { version: "2.0.0" } })

    await app.controller.start()

    expect(app.calls).toEqual(["check", "download"])
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })

  test("clears a target already installed before checking", async () => {
    const app = setup({ currentVersion: "2.0.0", ready: { version: "2.0.0" } })

    await app.controller.start()

    expect(app.getReady()).toBeUndefined()
    expect(app.calls).toEqual(["check"])
  })

  test("coalesces concurrent checks", async () => {
    const app = setup()

    await Promise.all([app.controller.check(), app.controller.check(), app.controller.check()])

    expect(app.calls).toEqual(["check", "download"])
  })

  test("publishes download progress and tears down the progress listener", async () => {
    const calls: string[] = []
    const states: UpdaterState[] = []
    let resolveDownload: (() => void) | undefined
    let resolveDownloadStarted: (() => void) | undefined
    let emitProgress: ((progress: { percent?: number }) => void) | undefined
    let progressUnsubscribed = false
    const downloadStarted = new Promise<void>((resolve) => {
      resolveDownloadStarted = resolve
    })
    const controller = createUpdaterController({
      enabled: true,
      currentVersion: "1.0.0",
      backend: {
        checkForUpdates: async () => {
          calls.push("check")
          return { isUpdateAvailable: true, updateInfo: { version: "2.0.0" } }
        },
        downloadUpdate: async () => {
          calls.push("download")
          resolveDownloadStarted?.()
          await new Promise<void>((resolve) => {
            resolveDownload = resolve
          })
        },
        onDownloadProgress(listener) {
          emitProgress = listener
          return () => {
            progressUnsubscribed = true
          }
        },
        quitAndInstall() {
          calls.push("install")
        },
      },
      persistence: { get: () => undefined, set() {}, clear() {} },
      stop: async () => {},
    })
    controller.subscribe((state) => states.push(state))

    const check = controller.check()
    await downloadStarted
    emitProgress?.({ percent: 42.5 })
    emitProgress?.({ percent: -10 })
    emitProgress?.({ percent: 150 })
    resolveDownload?.()
    await check

    expect(calls).toEqual(["check", "download"])
    expect(states).toContainEqual({ status: "downloading", version: "2.0.0", percent: 42.5 })
    expect(states).toContainEqual({ status: "downloading", version: "2.0.0", percent: 0 })
    expect(states).toContainEqual({ status: "downloading", version: "2.0.0", percent: 100 })
    expect(progressUnsubscribed).toBe(true)
    expect(controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })

  test("returns to ready when quitAndInstall returns without exiting", async () => {
    const app = setup()
    await app.controller.start()

    await app.controller.install()

    expect(app.calls).toEqual(["check", "download", "stop", "install"])
    expect(app.controller.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })

  test("returns to ready when installation cannot start", async () => {
    const app = setup()
    await app.controller.start()

    const failed = createUpdaterController({
      enabled: true,
      currentVersion: "1.0.0",
      backend: {
        checkForUpdates: async () => ({ isUpdateAvailable: true, updateInfo: { version: "2.0.0" } }),
        downloadUpdate: async () => {},
        quitAndInstall() {},
      },
      persistence: { get: () => undefined, set() {}, clear() {} },
      stop: async () => {
        throw new Error("stop failed")
      },
    })
    await failed.start()

    await expect(failed.install()).rejects.toThrow("stop failed")
    expect(failed.getState()).toEqual({ status: "ready", version: "2.0.0" })
  })
})
