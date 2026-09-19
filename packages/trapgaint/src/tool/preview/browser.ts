import { spawn, type ChildProcess } from "child_process"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { Cdp } from "./cdp"

/**
 * Launches the browser the preview renders in and attaches to one page target.
 *
 * A throwaway `--user-data-dir` per preview keeps this out of the user's real
 * profile: no cookies or logged-in sessions are visible to the page under test,
 * and nothing the page does survives the preview. Headless by default because
 * the CLI has no window to put it in; the desktop backend supplies its own.
 */

const START_TIMEOUT_MS = 30_000
const ENDPOINT = /DevTools listening on (ws:\/\/\S+)/

function args(input: { readonly userDataDir: string; readonly headless: boolean }) {
  const flags = [
    "--remote-debugging-port=0",
    `--user-data-dir=${input.userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-extensions",
    "--disable-component-update",
    "--metrics-recording-only",
    "--mute-audio",
    "--password-store=basic",
    "--use-mock-keychain",
    // The dev server is the user's own machine; a self-signed cert on
    // https://localhost is the normal case, not a warning worth blocking on.
    "--ignore-certificate-errors",
  ]
  if (input.headless) flags.push("--headless=new", "--hide-scrollbars")
  return flags
}

export type Launched = {
  readonly child: ChildProcess
  readonly connection: Cdp.Connection
  readonly userDataDir: string
}

/** Chromium prints its websocket endpoint to stderr once, on startup. */
function endpointOf(child: ChildProcess, timeoutMs: number) {
  return new Promise<string>((resolve, reject) => {
    let buffered = ""
    let settled = false
    const finish = (run: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      child.stderr?.off("data", onData)
      child.off("exit", onExit)
      run()
    }
    const onData = (chunk: string) => {
      buffered += chunk
      const match = buffered.match(ENDPOINT)
      if (match) finish(() => resolve(match[1]!))
    }
    const onExit = (code: number | null) =>
      finish(() =>
        reject(new Error(`The browser exited with code ${code ?? "unknown"} before it was ready.\n${buffered.trim()}`)),
      )
    const timer = setTimeout(
      () => finish(() => reject(new Error(`The browser did not report a DevTools endpoint within ${timeoutMs} ms.`))),
      timeoutMs,
    )
    ;(timer as { unref?: () => void }).unref?.()
    child.stderr?.setEncoding("utf8")
    child.stderr?.on("data", onData)
    child.once("exit", onExit)
  })
}

export async function launch(input: {
  readonly executable: string
  readonly headless?: boolean
  readonly timeoutMs?: number
}): Promise<Launched> {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), "trapgaint-preview-"))
  const child = spawn(input.executable, args({ userDataDir, headless: input.headless !== false }), {
    stdio: ["ignore", "ignore", "pipe"],
    shell: false,
    detached: process.platform !== "win32",
  })
  try {
    const endpoint = await endpointOf(child, input.timeoutMs ?? START_TIMEOUT_MS)
    const connection = await Cdp.connect(endpoint)
    return { child, connection, userDataDir }
  } catch (cause) {
    kill(child)
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {})
    throw cause
  }
}

export function kill(child: ChildProcess) {
  const pid = child.pid
  if (!pid) return
  try {
    if (process.platform === "win32") child.kill("SIGKILL")
    else process.kill(-pid, "SIGKILL")
  } catch {
    try {
      child.kill("SIGKILL")
    } catch {}
  }
}

export async function dispose(launched: Launched) {
  launched.connection.close()
  kill(launched.child)
  await fs.rm(launched.userDataDir, { recursive: true, force: true }).catch(() => {})
}

/**
 * Opens a tab and attaches to it flattened, which is what lets every later call
 * carry a `sessionId` over the one browser-level socket.
 */
export async function attach(connection: Cdp.Connection) {
  const target = await connection.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" })
  const session = await connection.send<{ sessionId: string }>("Target.attachToTarget", {
    targetId: target.targetId,
    flatten: true,
  })
  return { targetID: target.targetId, sessionID: session.sessionId }
}

export * as PreviewChromium from "./browser"
