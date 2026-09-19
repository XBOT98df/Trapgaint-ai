/**
 * One preview page, expressed as the CDP calls the tools need.
 *
 * Everything goes through `Surface`, not a concrete socket: the CLI backend
 * fulfils it with the websocket from `browser.ts`, and the desktop backend
 * fulfils it with `webContents.debugger` over IPC. Because both speak the same
 * domains, `preview_click` behaves identically whichever one is behind it —
 * there is no second implementation to drift.
 */

const MAX_CONSOLE = 500
const MAX_REQUESTS = 300

/** The subset of a CDP connection a page needs; both backends provide it. */
export interface Surface {
  send<T = any>(method: string, params?: Record<string, unknown>): Promise<T>
  on(method: string, handler: (params: any) => void): () => void
}

export type Level = "log" | "info" | "warn" | "error" | "debug"

export type ConsoleEntry = {
  readonly level: Level
  readonly text: string
  readonly at: number
  readonly url?: string
  readonly line?: number
}

export type Request = {
  readonly id: string
  readonly method: string
  readonly url: string
  status?: number
  statusText?: string
  mimeType?: string
  failure?: string
  readonly at: number
}

export type Viewport = {
  readonly width: number
  readonly height: number
  readonly mobile: boolean
  readonly deviceScaleFactor: number
}

export type ColorScheme = "light" | "dark"

/** Chrome on Android, so a project that gates on the UA sees a phone. */
const MOBILE_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"

export class Page {
  readonly surface: Surface
  private readonly console: ConsoleEntry[] = []
  private readonly requests: Request[] = []
  private readonly byID = new Map<string, Request>()
  private readonly unsubscribe: Array<() => void> = []
  /** Sticky on purpose — see `resize`. `undefined` means no override is installed. */
  viewport: Viewport | undefined
  colorScheme: ColorScheme | undefined

  private constructor(surface: Surface) {
    this.surface = surface
  }

  static async open(surface: Surface) {
    const page = new Page(surface)
    // Console and log entries arrive from two different domains: `Runtime` for
    // `console.*` calls, `Log` for the browser's own messages (failed
    // subresources, CSP violations), and neither is a superset of the other.
    await surface.send("Runtime.enable")
    await surface.send("Log.enable")
    await surface.send("Page.enable")
    await surface.send("Network.enable")
    await surface.send("DOM.enable")
    await surface.send("CSS.enable")
    page.listen()
    page.listenNetwork()
    return page
  }

  private listen() {
    this.unsubscribe.push(
      this.surface.on("Runtime.consoleAPICalled", (params) => {
        this.record({
          level: normalize(params.type),
          text: (params.args ?? []).map(preview).join(" "),
          at: Date.now(),
          url: params.stackTrace?.callFrames?.[0]?.url,
          line: params.stackTrace?.callFrames?.[0]?.lineNumber,
        })
      }),
      this.surface.on("Runtime.exceptionThrown", (params) => {
        const detail = params.exceptionDetails ?? {}
        this.record({
          level: "error",
          text: detail.exception?.description ?? detail.text ?? "Uncaught exception",
          at: Date.now(),
          url: detail.url,
          line: detail.lineNumber,
        })
      }),
      this.surface.on("Log.entryAdded", (params) => {
        const entry = params.entry ?? {}
        this.record({
          level: normalize(entry.level),
          text: entry.text ?? "",
          at: Date.now(),
          url: entry.url,
          line: entry.lineNumber,
        })
      }),
    )
  }

  private listenNetwork() {
    this.unsubscribe.push(
      this.surface.on("Network.requestWillBeSent", (params) => {
        const entry: Request = {
          id: params.requestId,
          method: params.request?.method ?? "GET",
          url: params.request?.url ?? "",
          at: Date.now(),
        }
        this.byID.set(entry.id, entry)
        this.requests.push(entry)
        if (this.requests.length > MAX_REQUESTS) {
          const dropped = this.requests.splice(0, this.requests.length - MAX_REQUESTS)
          for (const item of dropped) this.byID.delete(item.id)
        }
      }),
      this.surface.on("Network.responseReceived", (params) => {
        const entry = this.byID.get(params.requestId)
        if (!entry) return
        entry.status = params.response?.status
        entry.statusText = params.response?.statusText
        entry.mimeType = params.response?.mimeType
      }),
      this.surface.on("Network.loadingFailed", (params) => {
        const entry = this.byID.get(params.requestId)
        if (!entry) return
        entry.failure = params.errorText ?? "failed"
      }),
    )
  }

  private record(entry: ConsoleEntry) {
    this.console.push(entry)
    if (this.console.length > MAX_CONSOLE) this.console.splice(0, this.console.length - MAX_CONSOLE)
  }

  dispose() {
    for (const off of this.unsubscribe) off()
    this.unsubscribe.length = 0
  }

  /** Waits for the load event rather than returning on the first byte. */
  async navigate(url: string, timeoutMs = 30_000) {
    const settled = this.once("Page.loadEventFired", timeoutMs)
    const result = await this.surface.send<{ errorText?: string }>("Page.navigate", { url })
    if (result.errorText) throw new Error(`Could not load ${url}: ${result.errorText}`)
    await settled
  }

  async reload(timeoutMs = 30_000) {
    const settled = this.once("Page.loadEventFired", timeoutMs)
    await this.surface.send("Page.reload", { ignoreCache: false })
    await settled
  }

  /** Resolves on the event, or on the timeout — a page that never fires `load` still answers. */
  private once(method: string, timeoutMs: number) {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        off()
        resolve()
      }, timeoutMs)
      ;(timer as { unref?: () => void }).unref?.()
      const off = this.surface.on(method, () => {
        clearTimeout(timer)
        off()
        resolve()
      })
    })
  }

  /**
   * Returns the value as JSON. Errors inside the expression come back as thrown
   * errors rather than a silent `undefined`, since a typo in a debugging snippet
   * that reads as "no result" is worse than one that reads as a failure.
   */
  async evaluate(expression: string, timeoutMs = 30_000) {
    const result = await this.surface.send<{
      result?: { type: string; value?: unknown; description?: string }
      exceptionDetails?: { text?: string; exception?: { description?: string } }
    }>("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
      timeout: timeoutMs,
    })
    if (result.exceptionDetails) {
      const detail = result.exceptionDetails
      throw new Error(detail.exception?.description ?? detail.text ?? "The expression threw.")
    }
    const value = result.result
    if (!value || value.type === "undefined") return undefined
    return value.value ?? value.description
  }

  /** Base64 JPEG: a preview is read for layout, and a PNG of a full page is far larger. */
  async screenshot(scale = 1) {
    if (scale === 1) {
      const shot = await this.surface.send<{ data: string }>("Page.captureScreenshot", {
        format: "jpeg",
        quality: 80,
        captureBeyondViewport: false,
      })
      return shot.data
    }
    // `clip.scale` is the only way to shrink the image without disturbing the
    // emulated viewport, which the model may be mid-way through testing against.
    const metrics = await this.surface.send<{
      cssLayoutViewport: { clientWidth: number; clientHeight: number }
    }>("Page.getLayoutMetrics")
    const shot = await this.surface.send<{ data: string }>("Page.captureScreenshot", {
      format: "jpeg",
      quality: 80,
      captureBeyondViewport: false,
      clip: {
        x: 0,
        y: 0,
        width: metrics.cssLayoutViewport.clientWidth,
        height: metrics.cssLayoutViewport.clientHeight,
        scale,
      },
    })
    return shot.data
  }

  /**
   * Installs a viewport override, and keeps it. It deliberately survives reloads
   * and navigation: a responsive bug is usually two or three reloads deep, and an
   * emulation that reset itself on every `location.reload()` would quietly test
   * the desktop layout while the model believed it was on a phone. `clear()` is
   * the only way out, which is why the tool tells the caller to reset when done.
   *
   * Under 768px it also emulates the device, not just the box — Android UA, touch
   * points, and mouse-to-touch translation — because a width alone leaves hover
   * states working and load-time device gates taking the desktop branch.
   */
  async resize(input: { width: number; height: number; deviceScaleFactor?: number }) {
    const mobile = input.width < 768
    const deviceScaleFactor = input.deviceScaleFactor ?? (mobile ? 3 : 1)
    await this.surface.send("Emulation.setDeviceMetricsOverride", {
      width: Math.round(input.width),
      height: Math.round(input.height),
      deviceScaleFactor,
      mobile,
      screenWidth: Math.round(input.width),
      screenHeight: Math.round(input.height),
    })
    await this.surface.send("Emulation.setTouchEmulationEnabled", {
      enabled: mobile,
      maxTouchPoints: mobile ? 5 : 1,
    })
    await this.surface
      .send("Emulation.setEmitTouchEventsForMouse", { enabled: mobile, configuration: mobile ? "mobile" : "desktop" })
      .catch(() => {})
    await this.surface.send("Emulation.setUserAgentOverride", mobile ? { userAgent: MOBILE_UA } : { userAgent: "" })
    this.viewport = { width: Math.round(input.width), height: Math.round(input.height), mobile, deviceScaleFactor }
    return this.viewport
  }

  /** Back to the host window's own size. Leaves `colorScheme` alone, which is a separate override. */
  async clearViewport() {
    await this.surface.send("Emulation.clearDeviceMetricsOverride")
    await this.surface.send("Emulation.setTouchEmulationEnabled", { enabled: false, maxTouchPoints: 1 })
    await this.surface
      .send("Emulation.setEmitTouchEventsForMouse", { enabled: false, configuration: "desktop" })
      .catch(() => {})
    await this.surface.send("Emulation.setUserAgentOverride", { userAgent: "" })
    this.viewport = undefined
  }

  async setColorScheme(scheme: ColorScheme | undefined) {
    await this.surface.send("Emulation.setEmulatedMedia", {
      features: scheme ? [{ name: "prefers-color-scheme", value: scheme }] : [],
    })
    this.colorScheme = scheme
  }

  logs(input: { level?: "all" | "error" | "warn"; limit?: number } = {}) {
    const wanted = input.level ?? "all"
    const selected = this.console.filter((entry) => {
      if (wanted === "error") return entry.level === "error"
      if (wanted === "warn") return entry.level === "error" || entry.level === "warn"
      return true
    })
    return selected.slice(-(input.limit ?? 100))
  }

  network(input: { failedOnly?: boolean } = {}) {
    const selected = input.failedOnly
      ? this.requests.filter((entry) => entry.failure !== undefined || (entry.status ?? 0) >= 400)
      : this.requests
    return selected.slice()
  }

  async responseBody(requestID: string) {
    if (!this.byID.has(requestID)) {
      throw new Error(`No request "${requestID}" was recorded for this page. List the requests first.`)
    }
    const result = await this.surface.send<{ body: string; base64Encoded: boolean }>("Network.getResponseBody", {
      requestId: requestID,
    })
    return result.base64Encoded ? Buffer.from(result.body, "base64").toString("utf8") : result.body
  }

  async url() {
    const value = await this.evaluate("window.location.href")
    return typeof value === "string" ? value : ""
  }
}

function normalize(raw: unknown): Level {
  switch (raw) {
    case "error":
    case "assert":
      return "error"
    case "warning":
    case "warn":
      return "warn"
    case "debug":
    case "verbose":
      return "debug"
    case "info":
      return "info"
    default:
      return "log"
  }
}

/** Console arguments arrive as remote objects; only the by-value part is printable. */
function preview(arg: { type?: string; value?: unknown; description?: string; preview?: { description?: string } }) {
  if (arg.value !== undefined) return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value)
  return arg.description ?? arg.preview?.description ?? `[${arg.type ?? "unknown"}]`
}

export * as PreviewPage from "./page"
