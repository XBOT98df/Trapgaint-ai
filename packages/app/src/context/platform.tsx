import { createSimpleContext } from "@trapgaint-ai/ui/context"
import type { AsyncStorage, SyncStorage } from "@solid-primitives/storage"
import type { Accessor } from "solid-js"
import type { DesktopMenuAction } from "../desktop-menu"
import { ServerConnection } from "./server"
import type { WslServersPlatform } from "../wsl/types"
import type { UpdaterPlatform } from "../updater"
import type { DraftStore } from "@/utils/draft-store"

type PickerPaths = string | string[] | null
type OpenDirectoryPickerOptions = { title?: string; multiple?: boolean }
type OpenAttachmentPickerOptions = {
  title?: string
  multiple?: boolean
  accept?: string[]
  extensions?: string[]
  defaultPath?: string
}
type SaveFilePickerOptions = { title?: string; defaultPath?: string }
type PlatformName = "web" | "desktop"
/** The OS under a native shell. "desktop" is the tier — a native container that owns its own
 *  embedded server and can hand the UI real capabilities — not a form factor, so Android
 *  (Capacitor) reports it too. Chrome, window controls, and editor integrations stay off
 *  because they are additionally guarded on the OS or on the capability being present. */
type NativeOS = "macos" | "windows" | "linux" | "android"

export type DesktopPreferences = {
  launchAtLogin: boolean
  launchAtLoginSupported: boolean
  alwaysOnTop: boolean
  preventSleep: boolean
}

export type DesktopPreferencePatch = Partial<Pick<DesktopPreferences, "launchAtLogin" | "alwaysOnTop" | "preventSleep">>

export type FatalRendererErrorLog = {
  error: string
  url: string
  version?: string
  platform: PlatformName
  os?: NativeOS
}

type PlatformBase = {
  /** App version */
  version?: string

  /** Open a web or mail URL in the default system application */
  openExternal(url: string): void

  /** Open a local path in a local app (desktop only) */
  openPath?(path: string, app?: string): Promise<void>

  /** Open a local file URL in its default app (desktop only) */
  openLocalFile?(url: string): void

  /** Reveal a local path in the system file manager; false when the path does not exist (desktop only) */
  revealPath?(path: string): Promise<boolean>

  /** Restart the app  */
  restart(): Promise<void>

  /** Send a system notification */
  notify(title: string, description?: string, onClick?: () => void): Promise<void>

  /** Open a native attachment picker and read selected files sequentially (desktop only) */
  openAttachmentPickerDialog?(
    opts: OpenAttachmentPickerOptions,
    onFile: (file: File) => Promise<unknown>,
  ): Promise<void>

  /** Resolve the native source path for a desktop File. */
  getPathForFile?(file: File): string

  /** Open a native save file picker dialog (desktop only) */
  saveFilePickerDialog?(opts?: SaveFilePickerOptions): Promise<string | null>

  /** Storage mechanism, defaults to localStorage */
  storage?: (name?: string) => SyncStorage | AsyncStorage

  /** Prompt drafts, history, and their blobs. */
  draftStore?: DraftStore

  /** Stable platform window identity for window-scoped persistence */
  windowID?: string

  /** Application-global desktop updater */
  updater?: UpdaterPlatform

  /** Persistent native desktop window, startup, and power preferences. */
  desktopPreferences?: {
    get(): Promise<DesktopPreferences>
    update(patch: DesktopPreferencePatch): Promise<DesktopPreferences>
    subscribe(callback: (preferences: DesktopPreferences) => void): () => void
  }

  /** Fetch override */
  fetch?: typeof fetch

  /** Get the configured default server URL (platform-specific) */
  getDefaultServer?(): Promise<ServerConnection.Key | null>

  /** Set the default server URL to use on app startup (platform-specific) */
  setDefaultServer?(url: ServerConnection.Key | null): Promise<void> | void

  /** Manage WSL sidecar servers (Electron on Windows only) */
  wslServers?: WslServersPlatform

  /** Get the preferred display backend (desktop only) */
  getDisplayBackend?(): Promise<DisplayBackend | null> | DisplayBackend | null

  /** Set the preferred display backend (desktop only) */
  setDisplayBackend?(backend: DisplayBackend): Promise<void>

  /** Webview zoom level (desktop only) */
  webviewZoom?: Accessor<number>

  /** Whether the native desktop window is fullscreen */
  windowFullscreen?: Accessor<boolean>

  /** Match native window controls and appearance to the app theme. */
  setTitlebar?(theme: { mode: "light" | "dark"; scheme?: "system" | "light" | "dark" }): Promise<void>

  /** Change the macOS Dock icon using a bundled icon style. */
  setDockIcon?(style: string): Promise<void>

  /** Get whether native pinch/Ctrl-scroll zoom gestures are enabled (desktop only) */
  getPinchZoomEnabled?(): Promise<boolean> | boolean

  /** Allow native pinch/Ctrl-scroll zoom gestures (desktop only) */
  setPinchZoomEnabled?(enabled: boolean): Promise<void> | void

  /** Run a desktop-only menu action from the app chrome */
  runDesktopMenuAction?(action: DesktopMenuAction): Promise<void> | void

  /** Check if an editor app exists (desktop only) */
  checkAppExists?(appName: string): Promise<boolean>

  /** Read image from clipboard (desktop only) */
  readClipboardImage?(): Promise<File | null>

  /**
   * Capture a region of the native window as a PNG (desktop only). The rect is in CSS px
   * relative to the window, so a caller passes a framed element's bounding box. Captures the
   * compositor, so it works over a cross-origin preview iframe the renderer cannot screenshot.
   */
  capturePreview?(rect: { x: number; y: number; width: number; height: number }): Promise<File | null>

  /**
   * True when an HTTP server actually answers at `url` (desktop only). Used to tell a live dev
   * server from a stale address restored across app restarts, so the preview never frames a dead
   * one. Probes from the native shell, bypassing the renderer's same-origin and CSP limits.
   */
  probePreview?(url: string): Promise<boolean>

  /** Export collected diagnostic logs (desktop only) */
  exportDebugLogs?(): Promise<string>

  /** Force focus styles on interactive elements through desktop devtools (desktop only) */
  setForceFocus?(enabled: boolean): Promise<void>

  /** Record a fatal renderer error in platform logs (desktop only) */
  recordFatalRendererError?(error: FatalRendererErrorLog): Promise<void>

  /**
   * Offer the system back gesture to the UI before it means navigation (Android only).
   *
   * The handler returns true when it consumed the press — an open drawer or overlay closing instead
   * of the route changing, which is what the platform's own apps do. Returns a disposer; handlers
   * are offered the press newest first.
   */
  onSystemBack?(handler: () => boolean): () => void
}

export type Platform = PlatformBase &
  (
    | { platform: "web"; os?: never }
    | {
        platform: "desktop"
        os?: NativeOS
        openDirectoryPickerDialog(opts?: OpenDirectoryPickerOptions): Promise<PickerPaths>
      }
  )

export type { NativeOS }

export type DisplayBackend = "auto" | "wayland"

export const { use: usePlatform, provider: PlatformProvider } = createSimpleContext({
  name: "Platform",
  init: (props: { value: Platform }) => {
    return props.value
  },
})
