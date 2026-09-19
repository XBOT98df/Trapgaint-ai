import { Cdp } from "./cdp"
import { Page, type Surface } from "./page"
import { PreviewState } from "./state"

/**
 * The desktop backend, from the server's side of the process boundary.
 *
 * `packages/desktop` runs the agent server in an Electron utility process, so the
 * window the user watches and the tools that drive it are not in the same
 * process: a `WebContentsView` and its `webContents.debugger` can only exist in
 * the main process, and `PreviewState.setBackend` can only be called where the
 * tools live. This is the half that lives with the tools. It turns a message
 * channel into a `Surface`, so `Page` cannot tell whether the CDP it speaks is
 * going over a websocket to a headless Chromium or over IPC to a window on
 * screen.
 *
 * The protocol carries CDP methods and CDP events and nothing else. That is what
 * keeps one implementation of `resize`, `screenshot` and `click` correct for both
 * backends — there is no desktop variant of any operation to drift, only a
 * different way of posting the same calls. The other half is
 * `packages/desktop/src/main/preview-host.ts`, which declares the same three
 * types; they are duplicated rather than imported because the desktop package
 * depends on neither `@trapgaint-ai/trapgaint` nor `@trapgaint-ai/core`.
 */

const DEFAULT_TIMEOUT_MS = 30_000

/** Server to main. One `call` per request, echoed on the reply that settles it. */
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

/** Main to server. Results are correlated by `call`; events and losses are not. */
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

export interface Channel {
  post(command: Command): void
  /** Called once, with the only reader of the reply stream. */
  on(handler: (reply: Reply) => void): void
}

export interface Options {
  /** Reported by `preview_start`, so a transcript says which backend drew the page. */
  readonly kind?: string
  /** Per-request ceiling, as in `cdp.ts`: a slow call fails itself, not the session. */
  readonly timeoutMs?: number
}

type Pending = {
  readonly method: string
  /** Which view the call belongs to, so losing a window fails only its own calls. */
  readonly view: string | undefined
  readonly resolve: (value: any) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

type View = {
  readonly handlers: Map<string, Set<(params: any) => void>>
  /** Set when the window goes, and reused as the reason every later call fails. */
  lost: string | undefined
}

/** Builds the backend and makes it the one `preview_start` uses. */
export function install(channel: Channel, options: Options = {}) {
  const backend = make(channel, options)
  PreviewState.setBackend(backend)
  return backend
}

export function make(channel: Channel, options: Options = {}): PreviewState.Backend {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const pending = new Map<number, Pending>()
  const views = new Map<string, View>()
  let counter = 0

  const settle = (call: number) => {
    const entry = pending.get(call)
    if (!entry) return undefined
    pending.delete(call)
    clearTimeout(entry.timer)
    return entry
  }

  channel.on((reply) => {
    if (reply.kind === "result") {
      settle(reply.call)?.resolve(reply.value ?? {})
      return
    }
    if (reply.kind === "failed") {
      const entry = settle(reply.call)
      if (entry) entry.reject(new Cdp.ProtocolError(entry.method, reply.message))
      return
    }
    if (reply.kind === "event") {
      const view = views.get(reply.view)
      if (!view) return
      for (const handler of view.handlers.get(reply.method) ?? []) handler(reply.params ?? {})
      return
    }
    // The window closed, or the debugger detached. Anything still waiting on that
    // view has to fail now: the answer is never coming, and waiting out a 30 second
    // timeout would report it as slowness rather than as a closed window.
    const view = views.get(reply.view)
    if (view) {
      view.lost = reply.reason
      view.handlers.clear()
    }
    for (const [call, entry] of pending) {
      if (entry.view !== reply.view) continue
      pending.delete(call)
      clearTimeout(entry.timer)
      entry.reject(new Cdp.TransportError(`The preview window is gone: ${reply.reason}.`))
    }
  })

  const request = <T>(method: string, view: string | undefined, build: (call: number) => Command) =>
    new Promise<T>((resolve, reject) => {
      counter += 1
      const call = counter
      const timer = setTimeout(() => {
        pending.delete(call)
        reject(new Cdp.ProtocolError(method, `no response after ${timeoutMs} ms`))
      }, timeoutMs)
      // As in `cdp.ts`: a pending timer must not be the reason the CLI won't exit.
      ;(timer as { unref?: () => void }).unref?.()
      pending.set(call, { method, view, resolve, reject, timer })
      try {
        channel.post(build(call))
      } catch (cause) {
        pending.delete(call)
        clearTimeout(timer)
        reject(new Cdp.TransportError(`Could not send ${method} to the preview window: ${describe(cause)}`))
      }
    })

  const surface = (id: string): Surface => ({
    send: (method, params) => {
      const view = views.get(id)
      if (!view) {
        return Promise.reject(new Cdp.TransportError(`Cannot call ${method}: preview view "${id}" is not open.`))
      }
      if (view.lost) {
        return Promise.reject(
          new Cdp.TransportError(`Cannot call ${method}: the preview window is gone (${view.lost}).`),
        )
      }
      return request(method, id, (call) => ({ kind: "send", call, view: id, method, params: params ?? {} }))
    },
    on: (method, handler) => {
      const view = views.get(id)
      // A subscription on a view that has already gone is a no-op rather than a
      // throw: `Page.open` registers its listeners unconditionally, and a window
      // closing mid-open should surface as the failed CDP call, not as this.
      if (!view) return () => {}
      const set = view.handlers.get(method) ?? new Set<(params: any) => void>()
      set.add(handler)
      view.handlers.set(method, set)
      return () => {
        view.handlers.get(method)?.delete(handler)
      }
    },
  })

  return {
    kind: options.kind ?? "webcontentsview",
    async open(input) {
      const opened = await request<{ view?: string }>("open", undefined, (call) => ({
        kind: "open",
        call,
        origin: input.origin,
      }))
      const id = opened.view
      if (!id) throw new Cdp.TransportError("The preview window did not return a view to drive.")
      views.set(id, { handlers: new Map(), lost: undefined })

      let closed = false
      const close = async () => {
        if (closed) return
        closed = true
        const view = views.get(id)
        views.delete(id)
        // Nothing to close if the window took the view with it.
        if (view?.lost) return
        await request<unknown>("close", id, (call) => ({ kind: "close", call, view: id })).catch(() => {})
      }

      try {
        const page = await Page.open(surface(id))
        return {
          page,
          dispose: async () => {
            page.dispose()
            await close()
          },
        }
      } catch (cause) {
        await close()
        throw cause
      }
    },
  }
}

function describe(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

export * as PreviewRemote from "./remote-backend"
