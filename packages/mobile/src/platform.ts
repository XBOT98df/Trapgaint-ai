import { App } from "@capacitor/app"
import { Capacitor, registerPlugin } from "@capacitor/core"
import { Browser } from "@capacitor/browser"
import { LocalNotifications } from "@capacitor/local-notifications"
import { Preferences } from "@capacitor/preferences"
import { createBrowserDraftStore, ServerConnection, type Platform } from "@trapgaint-ai/app"
import pkg from "../package.json"
import { createAppUpdater, type AppUpdatesPlugin } from "./app-updates"
import { dismissOnBack, registerBackDismiss } from "./back-button"
import { EmbeddedServerHost, stopEmbeddedServer } from "./embedded-server"
import { createReadAloud } from "./read-aloud"
import { saveExportFile } from "./export-document"
import { keysInStore, scopedKey, storagePrefix } from "./storage-keys"

type Store = ReturnType<NonNullable<Platform["storage"]>>

const speech = registerPlugin<{
  available(): Promise<{ available: boolean }>
  listen(): Promise<{ text?: string }>
}>("SystemDictation")

const actions =
  Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("DeviceActions")
    ? registerPlugin<{
        savePdf(input: { title: string; content: string }): Promise<{ saved: boolean }>
        saveDownload(input: { filepath: string; bytes: number; mime: string }): Promise<{ saved: boolean }>
        openAlarm(input: { hour: number; minute: number; label?: string }): Promise<void>
      }>("DeviceActions")
    : undefined

/** Android reports the native-shell tier, not the web one: it owns its own embedded server and
 *  hands the UI real storage and notifications, which is what "desktop" means to the app. The
 *  window chrome, editor integrations and zoom controls stay off because every one of them is
 *  additionally guarded on the OS being macos/windows/linux or on the capability being present
 *  here — see packages/app/src/context/platform.tsx.
 *
 *  windowID is deliberately absent: there is one window, so window-scoped persistence should land
 *  in the global scope (packages/app/src/utils/persist.ts). */
const DEFAULT_SERVER_STORE = "trapgaint.mobile.dat"
const DEFAULT_SERVER_KEY = scopedKey(DEFAULT_SERVER_STORE, "default-server")

const storage = (() => {
  const cache = new Map<string, Store>()

  const createStorage = (name: string): Store => {
    const api = {
      getItem: async (key: string) => (await Preferences.get({ key: scopedKey(name, key) })).value,
      setItem: async (key: string, value: string) => {
        await Preferences.set({ key: scopedKey(name, key), value })
      },
      removeItem: async (key: string) => {
        await Preferences.remove({ key: scopedKey(name, key) })
      },
      clear: async () => {
        const { keys } = await Preferences.keys()
        for (const key of keys) {
          if (key.startsWith(storagePrefix(name))) await Preferences.remove({ key })
        }
      },
      key: async (index: number) => keysInStore(name, (await Preferences.keys()).keys)[index] ?? null,
      getLength: async () => keysInStore(name, (await Preferences.keys()).keys).length,
      get length() {
        return api.getLength()
      },
    }
    return api
  }

  return (name = "default.dat") => {
    const cached = cache.get(name)
    if (cached) return cached
    const api = createStorage(name)
    cache.set(name, api)
    return api
  }
})()

const notificationClicks = new Map<number, () => void>()
let lastNotificationID = 0
let notificationListener: Promise<unknown> | undefined

function listenForNotificationTaps() {
  notificationListener ??= LocalNotifications.addListener("localNotificationActionPerformed", (action) => {
    const handler = notificationClicks.get(action.notification.id)
    notificationClicks.delete(action.notification.id)
    handler?.()
  })
  return notificationListener
}

async function notificationsAllowed() {
  const current = await LocalNotifications.checkPermissions().catch(() => undefined)
  if (!current) return false
  if (current.display === "granted") return true
  if (current.display === "denied") return false
  const asked = await LocalNotifications.requestPermissions().catch(() => undefined)
  return asked?.display === "granted"
}

export function createPlatform(setSystemBarsDimmed: (dimmed: boolean) => void): Platform {
  return {
    platform: "desktop",
    os: "android",
    setSystemBarsDimmed,
    version: pkg.version,
    updater:
      import.meta.env.PROD && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("AppUpdates")
        ? createAppUpdater(registerPlugin<AppUpdatesPlugin>("AppUpdates"), pkg.version)
        : undefined,

    // Never reached: directoryPickerKind() routes android to the server-side directory browser,
    // because a WebView has no native directory dialog to open. The member exists because the
    // native tier of Platform requires it.
    async openDirectoryPickerDialog() {
      return null
    },

    openExternal(url: string) {
      void Browser.open({ url }).catch(() => {
        window.open(url, "_blank")
      })
    },

    storage,
    saveExportFile,
    savePdf: actions && (async (input) => (await actions.savePdf(input)).saved),
    saveDownload: actions && (async (input) => (await actions.saveDownload(input)).saved),
    openAlarm: actions && ((input) => actions.openAlarm(input)),
    dictation: {
      available: async () => (await speech.available()).available,
      listen: async () => (await speech.listen()).text ?? null,
    },
    readAloud: createReadAloud(),
    draftStore: createBrowserDraftStore(),
    personalInstructions: {
      read: async () => (await EmbeddedServerHost.readPersonalInstructions()).raw,
      write: async (previous, next) => (await EmbeddedServerHost.writePersonalInstructions({ previous, next })).saved,
    },

    // The one capability the app asks for that only exists here: an open drawer or overlay takes the
    // back press before it reaches the router (src/index.tsx).
    onSystemBack: registerBackDismiss,
    dispatchSystemBack: dismissOnBack,

    restart: async () => {
      // Stopping the runtime first means the reloaded UI starts a server that owns its port and
      // its database, instead of racing the one it just abandoned.
      await stopEmbeddedServer()
      window.location.reload()
    },

    notify: async (title, description, onClick) => {
      const state = await App.getState().catch(() => undefined)
      if (state ? state.isActive : document.hasFocus()) return
      if (!(await notificationsAllowed())) return

      const id = ++lastNotificationID
      if (onClick) {
        await listenForNotificationTaps()
        notificationClicks.set(id, onClick)
      }
      await LocalNotifications.schedule({
        notifications: [{ id, title, body: description ?? "" }],
      }).catch(() => notificationClicks.delete(id))
    },

    getDefaultServer: async () => {
      const { value } = await Preferences.get({ key: DEFAULT_SERVER_KEY }).catch(() => ({ value: null }))
      return value ? ServerConnection.Key.make(value) : null
    },

    setDefaultServer: async (url) => {
      if (!url) {
        await Preferences.remove({ key: DEFAULT_SERVER_KEY })
        return
      }
      await Preferences.set({ key: DEFAULT_SERVER_KEY, value: url })
    },
  }
}
