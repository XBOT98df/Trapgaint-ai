import net from "net"
import { spawn, type ChildProcess } from "child_process"

/**
 * The dev-server half of a preview: one long-lived child process per entry, its
 * output kept in a ring buffer, and a readiness check that waits for the port to
 * actually answer.
 *
 * Node's `spawn` rather than the Effect spawner, for the same reason
 * `unified-exec.ts` gives: the process has to outlive the tool call that started
 * it. Its own process group means stopping a preview takes the whole tree, not
 * just the `npm run dev` wrapper.
 */

const MAX_LINES = 2_000
const READY_INTERVAL_MS = 150

export type Line = {
  readonly stream: "stdout" | "stderr"
  readonly text: string
  readonly at: number
}

/** Bounded so a chatty server cannot grow the CLI's heap without limit. */
export class Ring {
  private lines: Line[] = []
  private dropped = 0

  push(stream: Line["stream"], chunk: string) {
    for (const text of chunk.split("\n")) {
      if (text === "") continue
      this.lines.push({ stream, text: strip(text), at: Date.now() })
    }
    if (this.lines.length <= MAX_LINES) return
    this.dropped += this.lines.length - MAX_LINES
    this.lines = this.lines.slice(this.lines.length - MAX_LINES)
  }

  read(input: { limit?: number; errorsOnly?: boolean; search?: string } = {}) {
    let selected = this.lines
    if (input.errorsOnly) selected = selected.filter((line) => line.stream === "stderr" || looksLikeError(line.text))
    if (input.search) {
      const needle = input.search.toLowerCase()
      selected = selected.filter((line) => line.text.toLowerCase().includes(needle))
    }
    const limit = input.limit ?? 200
    return { lines: selected.slice(-limit), dropped: this.dropped, total: selected.length }
  }
}

/** Dev servers colour their output; the model reads it as text, so the codes are noise. */
function strip(text: string) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\[[0-9;]*[A-Za-z]/g, "").replace(/\r/g, "")
}

const ERROR_HINTS = ["error", "failed", "cannot find", "unhandled", "exception", "econnrefused"]

function looksLikeError(text: string) {
  const lower = text.toLowerCase()
  return ERROR_HINTS.some((hint) => lower.includes(hint))
}

export type Started = {
  readonly child: ChildProcess
  readonly logs: Ring
  /** Set once the process is gone. `undefined` means still running. */
  readonly state: { exit?: number | null; signal?: string | null; done: boolean }
}

export function start(input: {
  readonly executable: string
  readonly args: ReadonlyArray<string>
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
}): Started {
  const child = spawn(input.executable, [...input.args], {
    cwd: input.cwd,
    env: input.env,
    stdio: ["ignore", "pipe", "pipe"],
    // No shell: the executable and its arguments arrive already split, so there
    // is no string for a project name or path to be reinterpreted inside.
    shell: false,
    detached: process.platform !== "win32",
  })

  const logs = new Ring()
  const state: Started["state"] = { done: false }
  let open = 2
  const closed = () => {
    open -= 1
    if (open === 0) state.done = true
  }
  for (const [stream, name] of [
    [child.stdout, "stdout"],
    [child.stderr, "stderr"],
  ] as const) {
    if (!stream) {
      closed()
      continue
    }
    stream.setEncoding("utf8")
    stream.on("data", (chunk: string) => logs.push(name, chunk))
    stream.on("close", closed)
    stream.on("error", closed)
  }
  child.on("exit", (code, signal) => {
    state.exit = code
    state.signal = signal
  })
  child.on("error", (cause) => {
    logs.push("stderr", cause instanceof Error ? cause.message : String(cause))
    state.exit = state.exit ?? null
    state.done = true
  })
  return { child, logs, state }
}

/** One TCP connect. Protocol-agnostic, so an https dev server counts as ready too. */
function knock(host: string, port: number, timeoutMs: number) {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect({ host, port })
    let settled = false
    const finish = (value: boolean) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(value)
    }
    socket.setTimeout(timeoutMs)
    socket.once("connect", () => finish(true))
    socket.once("timeout", () => finish(false))
    socket.once("error", () => finish(false))
  })
}

export type Ready = { readonly ready: true } | { readonly ready: false; readonly reason: string }

/**
 * Waits for the port to accept a connection. Gives up early when the child has
 * already exited — a build error means no amount of waiting will help, and its log
 * is the useful thing to report.
 */
export async function waitUntilReady(input: {
  readonly origin: string
  readonly timeoutMs: number
  readonly abort: AbortSignal
  readonly alive: () => boolean
}): Promise<Ready> {
  const url = new URL(input.origin)
  const host = url.hostname === "[::1]" ? "::1" : url.hostname
  const port = Number(url.port || (url.protocol === "https:" ? 443 : 80))
  const deadline = Date.now() + input.timeoutMs
  for (;;) {
    if (input.abort.aborted) return { ready: false, reason: "the turn was cancelled" }
    if (await knock(host, port, Math.max(250, Math.min(2_000, deadline - Date.now())))) return { ready: true }
    if (!input.alive()) return { ready: false, reason: "the dev server exited before it opened the port" }
    if (Date.now() >= deadline) {
      return { ready: false, reason: `nothing was listening on ${host}:${port} after ${input.timeoutMs} ms` }
    }
    await new Promise((resolve) => setTimeout(resolve, READY_INTERVAL_MS))
  }
}

export * as PreviewServer from "./dev-server"
