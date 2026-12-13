import { registerPlugin } from "@capacitor/core"
import { describeStartFailure, parseServerReady, type EmbeddedServer, type StartFailure } from "./server-ready"

export { describeStartFailure, parseServerReady, type EmbeddedServer, type StartFailure } from "./server-ready"

/** The backend is not a separate program the user installs and starts. It is the same
 *  packages/trapgaint bundle the desktop sidecar loads, running inside an embedded Node runtime
 *  that the Android project hosts, and this is the entire contract between the WebView and that
 *  runtime: start it, learn where it listens, stop it.
 *
 *  The name must match the @CapacitorPlugin(name = "EmbeddedServer") annotation on the native
 *  side — see packages/mobile/android-template/README.md. Until that class exists the bridge
 *  rejects start() with UNIMPLEMENTED, which is a permanent failure, not a slow one. */
export type EmbeddedServerPlugin = {
  /** Idempotent: when the runtime is already listening this resolves with the live server's
   *  details instead of starting a second one. Resolves only once the port is accepting
   *  connections, so the UI never races its first request against startup. */
  start(): Promise<unknown>
  stop(): Promise<void>
}

export const EmbeddedServerHost = registerPlugin<
  EmbeddedServerPlugin & {
    readPersonalInstructions(): Promise<{ raw: string | null }>
    writePersonalInstructions(value: { previous: string | null; next: string | null }): Promise<{ saved: boolean }>
  }
>("EmbeddedServer")

/** What the UI is allowed to know about a startup that has not finished. `retrying` carries the
 *  attempt count so a cold start does not have to look like a fault; `failed` is terminal. */
export type EmbeddedServerStatus =
  | { type: "starting" }
  | { type: "retrying"; attempt: number; message: string }
  | { type: "failed"; message: string }

/** One attempt: the server, or why this attempt did not produce one. */
export async function startEmbeddedServer(
  host: EmbeddedServerPlugin = EmbeddedServerHost,
): Promise<EmbeddedServer | StartFailure> {
  let ready: unknown
  try {
    ready = await host.start()
  } catch (error) {
    return describeStartFailure(error)
  }
  const server = parseServerReady(ready)
  // A start that resolves with a payload parseServerReady rejects is a broken host rather than a
  // slow one, but a second start() is defined to be idempotent, so retrying costs nothing and
  // covers a host that reports its port before it has one.
  return server ?? { message: "", permanent: false }
}

const RETRY_DELAYS = [500, 1000, 2000, 4000]

/** Keeps trying until a server is listening, and reports every attempt that fails so the UI can
 *  stop looking like a hang. Desktop can afford to be silent while its sidecar starts, because
 *  there the main process owns the retry and window.api.awaitInitialization() simply stays pending;
 *  here the WebView is the only thing that can say anything, so an unexplained splash is the whole
 *  failure mode.
 *
 *  Retrying rather than failing is the right shape for a phone: cold-starting a Node runtime can
 *  lose a race with the WebView, the first launch after an install has to unpack the backend's
 *  assets, and Android can kill the runtime at any point once the app is backgrounded. A permanent
 *  failure is the exception — it resolves undefined, because there is nothing left to wait for. */
export async function startEmbeddedServerWithRetry(
  options: {
    host?: EmbeddedServerPlugin
    wait?: (ms: number) => Promise<void>
    onStatus?: (status: EmbeddedServerStatus) => void
  } = {},
): Promise<EmbeddedServer | undefined> {
  const host = options.host ?? EmbeddedServerHost
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  for (let attempt = 1; ; attempt++) {
    const result = await startEmbeddedServer(host)
    if (!("permanent" in result)) return result
    console.error(`embedded server failed to start (attempt ${attempt}): ${result.message || "no detail"}`)
    if (result.permanent) {
      options.onStatus?.({ type: "failed", message: result.message })
      return undefined
    }
    options.onStatus?.({ type: "retrying", attempt, message: result.message })
    await wait(RETRY_DELAYS[Math.min(attempt - 1, RETRY_DELAYS.length - 1)])
  }
}

export async function stopEmbeddedServer(host: EmbeddedServerPlugin = EmbeddedServerHost) {
  await host.stop().catch(() => undefined)
}
