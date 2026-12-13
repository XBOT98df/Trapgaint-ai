// @refresh reload

import { App as Native } from "@capacitor/app"
import { Capacitor, registerPlugin } from "@capacitor/core"
import {
  AppBaseProviders,
  AppInterface,
  loadLocaleDict,
  localSidecarConnection,
  normalizeLocale,
  PlatformProvider,
  ServerConnection,
  useLanguage,
  type Locale,
} from "@trapgaint-ai/app"
import { Splash } from "@trapgaint-ai/ui/logo"
import { useTheme } from "@trapgaint-ai/ui/theme/context"
import { createMemoryHistory, MemoryRouter, type BaseRouterProps } from "@solidjs/router"
import { createEffect, createMemo, createResource, createSignal, onCleanup, Show, Suspense } from "solid-js"
import { render } from "solid-js/web"
import { createForegroundCheck } from "./app-updates"
import { backButtonAction, dismissOnBack } from "./back-button"
import { startEmbeddedServerWithRetry, type EmbeddedServerStatus } from "./embedded-server"
import { createPlatform } from "./platform"
import "./styles.css"

const [barsDimmed, setBarsDimmed] = createSignal(false)
const browserPreview = import.meta.env.DEV && !Capacitor.isNativePlatform()
const platform = createPlatform(setBarsDimmed)
const systemBars = registerPlugin<{ setTheme(input: { dark: boolean; dimmed: boolean }): Promise<void> }>(
  "WorkbenchSystemBars",
)
const LAST_ACTIVE_URL_KEY = "trapgaint.mobile.last-active-url"

/** There is one window, so the last route is remembered globally rather than per window as it is
 *  on desktop. */
function getLastActiveUrl() {
  try {
    const value = localStorage.getItem(LAST_ACTIVE_URL_KEY)
    if (value?.startsWith("/") && !value.startsWith("//")) return value
  } catch {}
  return "/"
}

function setLastActiveUrl(value: string) {
  try {
    localStorage.setItem(LAST_ACTIVE_URL_KEY, value)
  } catch {}
}

function MobileRouter(props: BaseRouterProps) {
  const history = createMemoryHistory()
  const initialUrl = getLastActiveUrl()
  if (initialUrl !== "/") history.set({ value: initialUrl, replace: true, scroll: false })
  onCleanup(history.listen((value) => setLastActiveUrl(value)))

  // The system back gesture drives the same history the UI navigates with, so it walks back
  // through the app instead of dropping straight out of it — but anything the UI has put over the
  // page gets the press first, so back closes the sidebar drawer rather than navigating behind it.
  const listener = Native.addListener("backButton", () => {
    // Portalled menus can sit above the native drawer or a settings dialog. Let their
    // existing Escape handler close the top menu and restore focus to its trigger.
    const menus = document.querySelectorAll<HTMLElement>(
      '[role="menu"][data-expanded], [data-slot="select-v2-content"][data-expanded], [data-component="popover-content"][data-expanded]',
    )
    const menu = menus[menus.length - 1]
    if (menu && !menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })))
      return
    if (dismissOnBack()) return
    const current = history.get()
    if (backButtonAction(current) === "back") {
      history.back()
      if (history.get() !== current && history.get() !== "/") return
    }
    void Native.exitApp()
  })
  onCleanup(() => void listener.then((handle) => handle.remove()))

  return <MemoryRouter {...props} history={history} />
}

function LoadingSplash() {
  return (
    <div class="h-dvh w-screen flex flex-col items-center justify-center">
      <Splash />
    </div>
  )
}

/** The splash, until waiting stops being plausible — then the same words the shared UI uses for a
 *  server it cannot reach, with whatever the native bridge said underneath it. A missing
 *  EmbeddedServer plugin is otherwise indistinguishable from a slow cold start, and the difference
 *  is the difference between waiting and reinstalling.
 *
 *  Three attempts is about 3.5s of backoff, so a runtime that is merely unpacking its assets is
 *  never accused of being broken; a permanent failure skips the wait, since nothing will change. */
function Startup(props: { status: EmbeddedServerStatus }) {
  const language = useLanguage()
  const stalled = createMemo(() => {
    const status = props.status
    return status.type === "failed" || (status.type === "retrying" && status.attempt >= 3)
  })
  const detail = createMemo(() => (props.status.type === "starting" ? "" : props.status.message))

  return (
    <Show when={stalled()} fallback={<LoadingSplash />}>
      <div class="h-dvh w-screen flex flex-col items-center justify-center p-6">
        <div class="flex flex-col items-center max-w-md text-center">
          <Splash class="mb-4" />
          <p class="text-14-regular text-text-base">
            {language.t("app.server.unreachable", { server: language.t("desktop.server.local") })}
          </p>
          <Show when={props.status.type === "retrying"}>
            <p class="mt-1 text-12-regular text-text-weak">{language.t("app.server.retrying")}</p>
          </Show>
          <Show when={detail()}>
            <p class="mt-4 text-12-regular text-text-weak font-mono break-words">{detail()}</p>
          </Show>
        </div>
      </div>
    </Show>
  )
}

/** The system bars sit outside the WebView and share the current screen's backdrop. */
function StatusBarTheme() {
  const theme = useTheme()
  createEffect(() => {
    if (browserPreview) return
    const dark = theme.mode() === "dark"
    void systemBars.setTheme({ dark, dimmed: barsDimmed() }).catch(() => undefined)
  })
  return null
}

function MobileRoot() {
  if (platform.updater) {
    const check = createForegroundCheck(platform.updater)
    void check()
    const listener = Native.addListener("appStateChange", (event) => {
      if (event.isActive) void check()
    })
    onCleanup(() => void listener.then((handle) => handle.remove()))
  }

  const loadLocale = async () => {
    const current = await platform.storage?.("trapgaint.global.dat").getItem("language")
    const legacy = current ? undefined : await platform.storage?.().getItem("language.v1")
    const raw = current ?? legacy
    if (!raw) return
    const locale = raw.match(/"locale"\s*:\s*"([^"]+)"/)?.[1]
    if (!locale) return
    const next = normalizeLocale(locale)
    if (next !== "en") await loadLocaleDict(next)
    return next satisfies Locale
  }

  // The embedded runtime picks the port and the password and reports them back, the inverse of
  // desktop where the main process picks them: a WebView cannot probe for a free port.
  const [status, setStatus] = createSignal<EmbeddedServerStatus>({ type: "starting" })
  const [server] = createResource(async () => {
    if (browserPreview)
      return {
        url: `http://${import.meta.env.VITE_TRAPGAINT_SERVER_HOST ?? "127.0.0.1"}:${import.meta.env.VITE_TRAPGAINT_SERVER_PORT ?? "4096"}`,
        defaultDirectory: import.meta.env.VITE_TRAPGAINT_DEFAULT_DIRECTORY,
      }
    return startEmbeddedServerWithRetry({ onStatus: setStatus })
  })
  const [defaultServer] = createResource(() => platform.getDefaultServer?.())
  const [locale] = createResource(loadLocale)

  function App() {
    const language = useLanguage()
    // server.latest is required, not just settled: mounting AppInterface with an empty server list
    // would put the UI in front of a server that does not exist. startEmbeddedServerWithRetry only
    // resolves with one once it is listening, so this stays on Startup until then, as desktop does.
    const ready = createMemo(() => !!server.latest && !defaultServer.loading && !locale.loading)
    const servers = createMemo(() => {
      const data = server.latest
      if (!data) return []
      return [localSidecarConnection(data, language.t("desktop.server.local"))]
    })
    // "sidecar" is the key the embedded server gets from ServerConnection.key, on either shell, so
    // a remembered default of a remote server still wins here exactly as it does on desktop.
    const startupServer = createMemo(() => ServerConnection.Key.make(defaultServer.latest ?? "sidecar"))

    return (
      <Show when={ready()} fallback={<Startup status={status()} />}>
        <Suspense fallback={<LoadingSplash />}>
          <AppInterface defaultServer={startupServer()} servers={servers()} router={MobileRouter} />
        </Suspense>
      </Show>
    )
  }

  return (
    <PlatformProvider value={platform}>
      <AppBaseProviders locale={locale.latest}>
        {/* Outside AppInterface so the system bars are themed while the splash is still up, which
            is most of what the user sees on a cold start. */}
        <StatusBarTheme />
        <App />
      </AppBaseProviders>
    </PlatformProvider>
  )
}

render(() => <MobileRoot />, document.getElementById("root")!)
