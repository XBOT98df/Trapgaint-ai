import { app, BrowserWindow, powerSaveBlocker } from "electron"
import type { DesktopPreferences } from "../preload/types"
import { getStore } from "./store"
import { getWindowID } from "./windows"
import {
  createDisplaySleepBlocker,
  readDesktopPreferences,
  requireDesktopPreferencePatch,
} from "./desktop-preferences-state"

const preferenceKey = "desktopPreferences"

export function createDesktopPreferencesController() {
  const store = getStore()
  const supported = app.isPackaged && (process.platform === "darwin" || process.platform === "win32")
  const saved = store.get(preferenceKey)
  let preferences = {
    launchAtLogin: false,
    alwaysOnTop: false,
    preventSleep: false,
    ...readDesktopPreferences(saved),
  }
  const power = createDisplaySleepBlocker(powerSaveBlocker)

  const get = (): DesktopPreferences => ({
    ...preferences,
    // The operating system remains authoritative when the user disables a login item outside the app.
    launchAtLogin: supported ? app.getLoginItemSettings().openAtLogin : false,
    launchAtLoginSupported: supported,
  })
  const applyWindow = (win: BrowserWindow) => {
    if (win.isDestroyed() || !getWindowID(win)) return
    win.setAlwaysOnTop(preferences.alwaysOnTop)
  }
  const update = (value: unknown) => {
    const patch = requireDesktopPreferencePatch(value)
    if (patch.launchAtLogin !== undefined) {
      if (!supported) throw new Error("Login items are not supported")
      app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin })
    }
    const next = {
      ...preferences,
      ...patch,
      launchAtLogin: supported ? app.getLoginItemSettings().openAtLogin : false,
    }
    store.set(preferenceKey, next)
    preferences = next
    power.setEnabled(preferences.preventSleep)
    const current = get()
    BrowserWindow.getAllWindows().forEach((win) => {
      applyWindow(win)
      if (win.webContents.isDestroyed()) return
      win.webContents.send("desktop-preferences-changed", current)
    })
    return current
  }

  power.setEnabled(preferences.preventSleep)
  BrowserWindow.getAllWindows().forEach(applyWindow)
  app.on("browser-window-created", (_event, win) => {
    win.once("ready-to-show", () => applyWindow(win))
  })
  app.once("will-quit", power.stop)
  return { get, update }
}
