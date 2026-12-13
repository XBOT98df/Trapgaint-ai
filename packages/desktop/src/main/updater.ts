import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { promisify } from "node:util"
import { app, dialog, shell } from "electron"
import pkg from "electron-updater"
import { CHANNEL, UPDATER_ENABLED } from "./constants"
import { createUpdaterController, type UpdaterDownloadProgress, type UpdaterReadyRecord } from "./updater-controller"
import { getLogger } from "./logging"
import { getStore } from "./store"
import { setAppQuitting } from "./windows"
import { nativeT } from "./native-translations"
import { desktopRelease, githubUpdates } from "./updater-feed"

const { autoUpdater } = pkg
const key = "ready"

export function setupAutoUpdater(stop: () => Promise<void>) {
  const logger = getLogger()
  autoUpdater.logger = logger
  autoUpdater.channel = CHANNEL === "beta" ? "beta" : "latest"
  autoUpdater.allowPrerelease = CHANNEL === "beta"
  autoUpdater.allowDowngrade = false
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  // A locally packaged .app may have no app-update.yml. Use the same public
  // provider as the installer even in that case.
  if (UPDATER_ENABLED && CHANNEL === "prod" && (process.platform === "darwin" || process.platform === "win32"))
    autoUpdater.setFeedURL({ ...githubUpdates, channel: autoUpdater.channel })
  logger.log("auto updater configured", {
    channel: autoUpdater.channel,
    allowPrerelease: autoUpdater.allowPrerelease,
    allowDowngrade: autoUpdater.allowDowngrade,
    currentVersion: app.getVersion(),
  })

  const store = getStore("trapgaint.updater")
  let nativeInstall: Promise<boolean> | undefined
  return createUpdaterController({
    enabled: UPDATER_ENABLED,
    currentVersion: app.getVersion(),
    backend: {
      async checkForUpdates() {
        const result = await autoUpdater.checkForUpdates()
        if (!result) throw new Error(nativeT("desktop.updater.dialog.checkFailed.message"))
        if (!result.isUpdateAvailable || CHANNEL !== "prod") return result
        if (process.platform !== "darwin" && process.platform !== "win32") return result
        const url = desktopRelease(result.updateInfo, process.platform)
        if (!url) throw new Error(nativeT("desktop.updater.dialog.checkFailed.message"))
        nativeInstall ??= canInstallNatively()
        if (await nativeInstall) return result
        return { ...result, openDownload: () => shell.openExternal(url) }
      },
      downloadUpdate: () => autoUpdater.downloadUpdate(),
      onDownloadProgress: (listener) => {
        const handler = (progress: UpdaterDownloadProgress) => listener(progress)
        autoUpdater.on("download-progress", handler)
        return () => autoUpdater.off("download-progress", handler)
      },
      quitAndInstall: () => {
        // quitAndInstall closes all windows before emitting before-quit, so
        // flag the quit first to keep window ids persisted for restore.
        setAppQuitting()
        try {
          autoUpdater.quitAndInstall()
        } catch (error) {
          // The install failed and the app keeps running; clear the flag so
          // deliberate window closes prune ids again.
          setAppQuitting(false)
          throw error
        }
      },
    },
    persistence: {
      get() {
        const value = store.get(key)
        if (!value || typeof value !== "object" || !("version" in value) || typeof value.version !== "string") return
        return { version: value.version } satisfies UpdaterReadyRecord
      },
      set: (value) => store.set(key, value),
      clear: () => store.delete(key),
    },
    stop,
    errorMessage: () => nativeT("desktop.updater.dialog.checkFailed.message"),
    log: (message, data) => logger.log(message, data),
  })
}

async function canInstallNatively() {
  // electron-updater still reads its cache and publisher settings from disk
  // when using a programmatic feed. Directory-only builds omit this file.
  if (!existsSync(join(process.resourcesPath, "app-update.yml"))) return false
  if (process.platform === "win32") return true

  // Squirrel.Mac needs a real signing identity. Apple silicon also signs
  // local builds ad hoc, so check the Apple trust anchor explicitly.
  return promisify(execFile)("/usr/bin/codesign", ["--verify", "-R=anchor apple generic", process.execPath], {
    timeout: 5000,
  }).then(
    () => true,
    () => false,
  )
}

export async function showUpdaterDialog(controller: ReturnType<typeof setupAutoUpdater>, alertOnFail: boolean) {
  const state = await controller.check()
  if (state.status === "error") {
    if (!alertOnFail) return
    await dialog.showMessageBox({
      type: "error",
      message: nativeT("desktop.updater.dialog.checkFailed.message"),
      title: nativeT("desktop.updater.dialog.checkFailed.title"),
    })
    return
  }
  if (state.status === "up-to-date") {
    if (!alertOnFail) return
    await dialog.showMessageBox({
      type: "info",
      message: nativeT("desktop.updater.dialog.upToDate.message"),
      title: nativeT("desktop.updater.dialog.upToDate.title"),
    })
    return
  }
  if (state.status !== "ready" && state.status !== "available") return

  const download = state.status === "available"
  const response = await dialog.showMessageBox({
    type: "info",
    message: nativeT(download ? "toast.update.description" : "desktop.updater.dialog.ready.message", {
      version: state.version,
    }),
    title: nativeT(download ? "toast.update.title" : "desktop.updater.dialog.ready.title"),
    buttons: [
      nativeT(download ? "settings.updates.action.download" : "desktop.updater.dialog.restart"),
      nativeT("desktop.updater.dialog.later"),
    ],
    defaultId: 0,
    cancelId: 1,
  })
  if (response.response !== 0) return
  const current = controller.getState()
  if (current.status !== state.status || current.version !== state.version) return
  await controller.install().catch(async (error) => {
    getLogger().warn("update installation failed", error)
    await dialog.showMessageBox({
      type: "error",
      message: nativeT("desktop.updater.dialog.checkFailed.message"),
      title: nativeT("desktop.updater.dialog.checkFailed.title"),
    })
  })
}
