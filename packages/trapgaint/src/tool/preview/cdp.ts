/**
 * A Chrome DevTools Protocol client with no dependencies beyond the global
 * `WebSocket`.
 *
 * The preview tools need exactly one browser abstraction, and CDP is the only
 * one both backends already speak: a headless Chromium launched with
 * `--remote-debugging-port` exposes it over a websocket, and Electron's
 * `webContents.debugger` exposes the same domains in-process. Driving the
 * protocol directly keeps Playwright a devDependency of the e2e suite instead
 * of a runtime dependency of the CLI, and keeps the desktop backend from
 * needing a second implementation of every operation.
 */

const DEFAULT_TIMEOUT_MS = 30_000

/** A protocol-level failure: the browser answered, and the answer was an error. */
export class ProtocolError extends Error {
  readonly method: string
  constructor(method: string, detail: string) {
    super(`${method} failed: ${detail}`)
    this.name = "ProtocolError"
    this.method = method
  }
}

/** The transport went away — the browser exited, or the socket was closed under us. */
export class TransportError extends Error {
  constructor(detail: string) {
    super(detail)
    this.name = "TransportError"
  }
}

export type Handler = (params: any, sessionID?: string) => void

export interface Connection {
  /**
   * `sessionID` selects a flattened target session. Every page operation passes
   * one; only browser-level domains (`Target`, `Browser`) omit it.
   */
  send<T = any>(method: string, params?: Record<string, unknown>, sessionID?: string): Promise<T>
  /** Returns an unsubscribe function. `method` of `"*"` receives every event. */
  on(method: string, handler: Handler): () => void
  close(): void
  readonly closed: boolean
}

type Pending = {
  readonly method: string
  readonly resolve: (value: any) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
}

export interface Options {
  /** Per-request ceiling. A navigation that outlasts it fails the call, not the session. */
  readonly timeoutMs?: number
}

export function connect(endpoint: string, options: Options = {}): Promise<Connection> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  return new Promise((resolve, reject) => {
    let socket: WebSocket
    try {
      socket = new WebSocket(endpoint)
    } catch (cause) {
      reject(new TransportError(`Could not open a DevTools socket at ${endpoint}: ${describe(cause)}`))
      return
    }

    const pending = new Map<number, Pending>()
    const handlers = new Map<string, Set<Handler>>()
    let counter = 0
    let closed = false

    const fail = (error: Error) => {
      if (closed) return
      closed = true
      for (const entry of pending.values()) {
        clearTimeout(entry.timer)
        entry.reject(error)
      }
      pending.clear()
      handlers.clear()
    }

    socket.addEventListener("message", (event) => {
      let message: any
      try {
        message = JSON.parse(typeof event.data === "string" ? event.data : String(event.data))
      } catch {
        return
      }
      if (typeof message.id === "number") {
        const entry = pending.get(message.id)
        if (!entry) return
        pending.delete(message.id)
        clearTimeout(entry.timer)
        if (message.error) entry.reject(new ProtocolError(entry.method, message.error.message ?? "unknown error"))
        else entry.resolve(message.result ?? {})
        return
      }
      if (typeof message.method !== "string") return
      for (const handler of handlers.get(message.method) ?? []) handler(message.params ?? {}, message.sessionId)
      for (const handler of handlers.get("*") ?? []) handler({ method: message.method, ...message.params }, message.sessionId)
    })

    socket.addEventListener("error", () => fail(new TransportError("The DevTools socket errored.")))
    socket.addEventListener("close", () => fail(new TransportError("The DevTools socket closed.")))

    socket.addEventListener("open", () => {
      const connection: Connection = {
        get closed() {
          return closed
        },
        send(method, params, sessionID) {
          if (closed) return Promise.reject(new TransportError(`Cannot call ${method}: the browser connection is gone.`))
          counter += 1
          const id = counter
          const payload: Record<string, unknown> = { id, method, params: params ?? {} }
          if (sessionID) payload.sessionId = sessionID
          return new Promise((ok, no) => {
            const timer = setTimeout(() => {
              pending.delete(id)
              no(new ProtocolError(method, `no response after ${timeoutMs} ms`))
            }, timeoutMs)
            // `unref` where the runtime has it: a pending timer must not be the
            // reason the CLI refuses to exit.
            ;(timer as { unref?: () => void }).unref?.()
            pending.set(id, { method, resolve: ok, reject: no, timer })
            try {
              socket.send(JSON.stringify(payload))
            } catch (cause) {
              pending.delete(id)
              clearTimeout(timer)
              no(new TransportError(`Could not send ${method}: ${describe(cause)}`))
            }
          })
        },
        on(method, handler) {
          const set = handlers.get(method) ?? new Set<Handler>()
          set.add(handler)
          handlers.set(method, set)
          return () => {
            handlers.get(method)?.delete(handler)
          }
        },
        close() {
          fail(new TransportError("The browser connection was closed."))
          try {
            socket.close()
          } catch {}
        },
      }
      resolve(connection)
    })
  })
}

function describe(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause)
}

export * as Cdp from "./cdp"
