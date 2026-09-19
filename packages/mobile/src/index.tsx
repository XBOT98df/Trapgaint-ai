// @refresh reload

import { App as Native } from "@capacitor/app"
import { StatusBar, Style } from "@capacitor/status-bar"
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
import { createEffect, createMemo, createResource, createSignal, onCleanup, Show } from "solid-js"
import { render } from "solid-js/web"
import { backButtonAction, dismissOnBack } from "./back-button"
import { startEmbeddedServerWithRetry, type EmbeddedServerStatus } from "./embedded-server"
import { createPlatform } from "./platform"
import "./styles.css"

const platform = createPlatform()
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
    if (dismissOnBack()) return
    if (backButtonAction(history.get()) === "back") history.back()
    else void Native.exitApp()
  })
  onCleanup(() => void listener.then((handle) => handle.remove()))

  return <MemoryRouter {...props} history={history} />
}

function LoadingSplash() {
  return (
    <div class="h-dvh w-screen flex flex-col items-center justify-center bg-background-base">
      <Splash class="w-16 h-20 opacity-50 animate-pulse" />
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
      <div class="h-dvh w-screen flex flex-col items-center justify-center bg-background-base p-6">
        <div class="flex flex-col items-center max-w-md text-center">
          <Splash class="w-12 h-15 mb-4" />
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

/** Keeps the status bar readable against whatever theme the UI resolved. The two colours are the
 *  ones the theme layer already writes to documentElement and to the theme-color meta tag
 *  (packages/ui/src/theme/context.tsx). */
function StatusBarTheme() {
  const theme = useTheme()
  createEffect(() => {
    const dark = theme.mode() === "dark"
    void StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => undefined)
    void StatusBar.setBackgroundColor({ color: dark ? "#080808" : "#fafafa" }).catch(() => undefined)
  })
  return null
}

function MobileRoot() {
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
  const [server] = createResource(() => startEmbeddedServerWithRetry({ onStatus: setStatus }))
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
        <AppInterface defaultServer={startupServer()} servers={servers()} router={MobileRouter} />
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
