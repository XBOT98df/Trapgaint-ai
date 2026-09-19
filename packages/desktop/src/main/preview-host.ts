import { BaseWindow, WebContentsView, session } from "electron"
import { write as writeLog } from "./logging"

/**
 * The Electron half of the preview backend: the window the user watches, and the
 * `webContents.debugger` the tools drive it through.
 *
 * The agent server runs in a utility process (see `server.ts`), so the preview
 * tools cannot touch a `WebContentsView` directly. They post CDP calls over the
 * sidecar message channel and this answers them. The counterpart is
 * `packages/trapgaint/src/tool/preview/remote-backend.ts`, which declares the same
 * `Command`/`Reply` pair; the two are duplicated rather than shared because the
 * desktop package depends on neither `@trapgaint-ai/trapgaint` nor
 * `@trapgaint-ai/core`, and a twenty-line wire protocol is a cheaper thing to keep
 * in step than a build-time dependency across a process boundary.
 *
 * The window this host owns is never shown. What the user watches is the app's
 * docked preview panel — a plain iframe pointed at the same loopback origin (see
 * the renderer's SessionPreviewTab). This hidden window exists only because the
 * tools need a real `WebContentsView` with a `webContents.debugger` to drive over
 * CDP, which can only live in the main process. Keeping the visible surface an
 * iframe means no bounds coordination: the renderer never has to tell the main
 * process where to put a native view on every resize, scroll and sidebar toggle.
 */

/** In-memory, so `persist:` is deliberately absent: the page under test gets no cookies of the user's. */
const PARTITION = "trapgaint-preview"
const DEBUGGER_PROTOCOL = "1.3"

export type Command =
  | { readonly kind: "open"; readonly call: number; readonly origin: string }
  | {
      readonly kind: "send"
      readonly call: number
      readonly view: string
      readonly method: string
      readonly params: Record<string, unknown>
    }
  | { readonly kind: "close"; readonly call: number; readonly view: string }

export type Reply =
  | { readonly kind: "result"; readonly call: number; readonly value?: unknown }
  | { readonly kind: "failed"; readonly call: number; readonly message: string }
  | {
      readonly kind: "event"
      readonly view: string
      readonly method: string
      readonly params?: Record<string, unknown>
    }
  | { readonly kind: "gone"; readonly view: string; readonly reason: string }

export type PreviewHost = {
  /** Feed it whatever arrived on the channel; anything that is not a command is ignored. */
  handle(value: unknown): void
  closeAll(): void
}

type Opened = {
  readonly id: string
  readonly view: WebContentsView
  lost: boolean
}

export function createPreviewHost(options: { readonly post: (reply: Reply) => void }): PreviewHost {
  const opened = new Map<string, Opened>()
  let window: BaseWindow | undefined
  let counter = 0

  const post = (reply: Reply) => {
    try {
      options.post(reply)
    } catch (error) {
      writeLog("preview", "could not post a reply to the server", { error: describe(error) }, "warn")
    }
  }

  /** One window for every preview, created on first use and reused after that. */
  const host = () => {
    if (window && !window.isDestroyed()) return window
    const created = new BaseWindow({ width: 1024, height: 768, show: false, title: "Preview" })
    created.on("resize", () => fit(created))
    created.on("closed", () => {
      window = undefined
      // The user closing the window is a legitimate way to end a preview, so every
      // view it held is reported lost rather than silently stopping answering.
      for (const id of Array.from(opened.keys())) lose(id, "the preview window was closed")
    })
    window = created
    return created
  }

  /** Every view fills the window; the most recently opened one is on top. */
  const fit = (win: BaseWindow) => {
    const bounds = win.getContentBounds()
    for (const entry of opened.values()) {
      entry.view.setBounds({ x: 0, y: 0, width: bounds.width, height: bounds.height })
    }
  }

  /** The view is unusable and the server needs to know now, not on the next timeout. */
  const lose = (id: string, reason: string) => {
    const entry = opened.get(id)
    if (!entry || entry.lost) return
    entry.lost = true
    opened.delete(id)
    detach(entry)
    if (window && !window.isDestroyed()) window.contentView.removeChildView(entry.view)
    post({ kind: "gone", view: id, reason })
  }

  const open = (origin: string) => {
    const win = host()
    const view = new WebContentsView({
      webPreferences: {
        // A throwaway partition, for the reason `browser.ts` uses a throwaway
        // `--user-data-dir`: the page under test is served from the repo and must
        // not be able to read the cookies or logged-in sessions of the app around it.
        session: session.fromPartition(PARTITION),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        // A hidden or occluded preview still has to produce frames, or
        // `Page.captureScreenshot` returns the last one it happened to draw.
        backgroundThrottling: false,
      },
    })
    counter += 1
    const id = `v${counter}`
    const contents = view.webContents
    contents.setWindowOpenHandler(({ url }) => {
      writeLog("preview", "blocked a popup from a preview", { url })
      return { action: "deny" }
    })
    try {
      contents.debugger.attach(DEBUGGER_PROTOCOL)
    } catch (error) {
      contents.close()
      throw new Error(
        `Could not attach the debugger to the preview: ${describe(error)}. Close its DevTools window and try again.`,
        { cause: error },
      )
    }
    contents.debugger.on("message", (_event, method, params) => {
      post({ kind: "event", view: id, method, params: params as Record<string, unknown> })
    })
    contents.debugger.on("detach", (_event, reason) => lose(id, `the debugger detached (${reason})`))
    contents.on("destroyed", () => lose(id, "the page was destroyed"))

    opened.set(id, { id, view, lost: false })
    win.contentView.addChildView(view)
    win.setTitle(`Preview — ${origin}`)
    fit(win)
    // The window is deliberately never shown: the user watches the page in the app's
    // docked preview panel (an iframe on the same origin), and this hidden window
    // exists only so the tools have a real `WebContentsView` to drive over CDP.
    // `backgroundThrottling: false` above keeps it rendering frames while hidden, so
    // `Page.captureScreenshot` still works.
    //
    // Prime the renderer. A WebContentsView added to a BaseWindow that is never
    // shown does not spin up its renderer process on its own, so the first CDP
    // call — `Runtime.enable`, sent by `Page.open` before it navigates — would hang
    // until it timed out ("Runtime.enable failed: no response after 30000 ms").
    // Loading a blank document forces the renderer to exist now; the real
    // navigation to `origin` still happens over CDP once the domains are enabled.
    void contents.loadURL("about:blank").catch((error) => {
      writeLog("preview", "could not prime the preview renderer", { error: describe(error) }, "warn")
    })
    return id
  }

  const close = (id: string) => {
    const entry = opened.get(id)
    if (!entry) return
    opened.delete(id)
    detach(entry)
    if (window && !window.isDestroyed()) {
      window.contentView.removeChildView(entry.view)
      // Nothing left to watch, so the window goes with the last preview.
      if (opened.size === 0) window.close()
    }
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close()
  }

  const send = (id: string, method: string, params: Record<string, unknown>) => {
    const entry = opened.get(id)
    if (!entry) throw new Error(`No preview view "${id}" is open.`)
    if (entry.view.webContents.isDestroyed()) throw new Error(`The page behind preview view "${id}" is gone.`)
    return entry.view.webContents.debugger.sendCommand(method, params)
  }

  const answer = (command: Command) => {
    if (command.kind === "open") return { view: open(command.origin) }
    if (command.kind === "close") {
      close(command.view)
      return {}
    }
    return send(command.view, command.method, command.params)
  }

  return {
    handle(value) {
      const command = parseCommand(value)
      if (!command) return
      void (async () => {
        try {
          post({ kind: "result", call: command.call, value: await answer(command) })
        } catch (error) {
          post({ kind: "failed", call: command.call, message: describe(error) })
        }
      })()
    },
    closeAll() {
      for (const id of Array.from(opened.keys())) close(id)
      if (window && !window.isDestroyed()) window.close()
    },
  }
}

function detach(entry: Opened) {
  const contents = entry.view.webContents
  if (contents.isDestroyed()) return
  try {
    if (contents.debugger.isAttached()) contents.debugger.detach()
  } catch {}
}

/**
 * The commands come from our own utility process, but they arrive as structured
 * clone from another process, so they are checked here the way `sidecar.ts` checks
 * the ones going the other way.
 */
export function parseCommand(value: unknown): Command | undefined {
  if (!value || typeof value !== "object") return undefined
  const command = value as Partial<Command> & { params?: unknown }
  if (typeof command.call !== "number") return undefined
  if (command.kind === "open") {
    return typeof command.origin === "string" ? { kind: "open", call: command.call, origin: command.origin } : undefined
  }
  if (command.kind === "close") {
    return typeof command.view === "string" ? { kind: "close", call: command.call, view: command.view } : undefined
  }
  if (command.kind !== "send") return undefined
  if (typeof command.view !== "string" || typeof command.method !== "string") return undefined
  const params = command.params
  return {
    kind: "send",
    call: command.call,
    view: command.view,
    method: command.method,
    params: params && typeof params === "object" ? params : {},
  }
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
