import { type ChildProcess, spawnSync } from "node:child_process"
import { isIPv6 } from "node:net"
import launch from "cross-spawn"

type Options<Config> = {
  /** Path to a bundled CLI. By default, the SDK looks for trapgaint on PATH. */
  executable?: string
  signal?: AbortSignal
  config?: Config
}

export type ServeOptions<Config> = Options<Config> & {
  hostname?: string
  port?: number
  timeout?: number
}

export type TerminalOptions<Config> = Options<Config> & {
  project?: string
  model?: string
  session?: string
  agent?: string
}

export async function startServer(options: ServeOptions<{ logLevel?: string }> = {}) {
  const args = ["serve", "--hostname=" + (options.hostname ?? "127.0.0.1"), "--port=" + (options.port ?? 4096)]
  if (options.config?.logLevel) args.push("--log-level=" + options.config.logLevel)
  const child = start(args, options, "pipe")
  const url = await waitForServer(child.proc, options.timeout ?? 5000, options.signal).catch((error) => {
    child.close()
    throw error
  })
  return { url, close: child.close, exited: child.exited }
}

export function startTui(options: TerminalOptions<unknown> = {}) {
  const args = []
  if (options.project) args.push("--project=" + options.project)
  if (options.model) args.push("--model=" + options.model)
  if (options.session) args.push("--session=" + options.session)
  if (options.agent) args.push("--agent=" + options.agent)
  const child = start(args, options, "inherit")
  return { close: child.close, exited: child.exited }
}

function start(args: string[], options: Options<unknown>, stdio: "inherit" | "pipe") {
  options.signal?.throwIfAborted()
  const proc = launch(options.executable ?? "trapgaint", args, {
    stdio,
    env: { ...process.env, TRAPGAINT_CONFIG_CONTENT: JSON.stringify(options.config ?? {}) },
  })
  const signal = options.signal
  let closed = false
  const clear = () => {
    closed = true
    signal?.removeEventListener("abort", close)
  }
  const close = () => {
    if (closed) return
    clear()
    stop(proc)
  }
  signal?.addEventListener("abort", close, { once: true })
  const exited = new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
    proc.once("close", (code, signal) => {
      clear()
      resolve({ code, signal })
    })
    proc.once("error", (error) => {
      clear()
      reject(error)
    })
  })
  // Existing callers may only use close(), including when the TUI fails to launch.
  void exited.catch(() => undefined)
  return { proc, close, exited }
}

function waitForServer(proc: ChildProcess, timeout: number, signal?: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    const limit = 8192
    let output = ""
    let pending = ""
    const remember = (chunk: string) => {
      output = (output + chunk).slice(-limit)
    }
    const clear = () => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      proc.off("close", exit)
      proc.off("error", fail)
      // Keep consuming both pipes so a verbose server cannot block on a full pipe.
      proc.stdout?.off("data", receive).resume()
      proc.stderr?.off("data", remember).resume()
    }
    const fail = (error: unknown) => {
      clear()
      reject(error)
    }
    const abort = () => fail(signal?.reason)
    const exit = (code: number | null, signal: string | null) => {
      const reason = signal ? "signal " + signal : "code " + code
      fail(new Error("Server exited with " + reason + (output.trim() ? "\nServer output: " + output : "")))
    }
    const receive = (chunk: string) => {
      remember(chunk)
      // The CLI writes a newline after the full URL. A partial port can already be a valid URL.
      const lines = (pending + chunk).split("\n")
      pending = lines.pop()!.slice(0, limit)
      for (const line of lines) {
        if (!line.startsWith("trapgaint server listening")) continue
        const url = serverUrl(line.trimEnd())
        if (!url) return fail(new Error("Failed to parse server url from output: " + line.slice(0, limit)))
        clear()
        resolve(url)
        return
      }
    }
    const timer = setTimeout(
      () => fail(new Error("Timeout waiting for server to start after " + timeout + "ms")),
      timeout,
    )
    proc.once("close", exit)
    proc.once("error", fail)
    proc.stdout?.setEncoding("utf8").on("data", receive)
    proc.stderr?.setEncoding("utf8").on("data", remember)
    signal?.addEventListener("abort", abort, { once: true })
    if (signal?.aborted) abort()
  })
}

function serverUrl(line: string) {
  const match = line.match(/^trapgaint server listening on (https?:\/\/)([^\s/\\@?#]+):(\d+)$/)
  if (!match || Number(match[3]) < 1) return
  // CLI output interpolates the hostname verbatim, including bare IPv6 literals.
  const host = isIPv6(match[2]) ? "[" + match[2] + "]" : match[2]
  const url = match[1] + host + ":" + match[3]
  if (URL.canParse(url)) return url
}

// The published SDK cannot depend on trapgaint's process utilities.
function stop(proc: ChildProcess) {
  if (!proc.pid || proc.killed || proc.exitCode !== null || proc.signalCode !== null) return
  if (process.platform === "win32") {
    const out = spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { windowsHide: true })
    if (!out.error && out.status === 0) return
  }
  if (!proc.kill()) return
  const timer = setTimeout(() => proc.kill("SIGKILL"), 5000)
  timer.unref()
  proc.once("exit", () => clearTimeout(timer))
}
