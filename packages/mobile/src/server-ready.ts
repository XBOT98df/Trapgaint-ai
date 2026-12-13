export type EmbeddedServer = {
  url: string
  username: string
  password: string
  defaultDirectory?: string
}

/** Why one `start()` did not produce a server. `permanent` is the difference between a runtime that
 *  has not come up yet and one that never will. */
export type StartFailure = {
  message: string
  permanent: boolean
}

/** Capacitor's own codes. `UNIMPLEMENTED` is what the bridge rejects with when nothing native
 *  answers to the plugin name — on Android that means the runtime host is missing from the
 *  generated project, which no amount of retrying will conjure up. `UNAVAILABLE` is the same shape
 *  of answer from a plugin that is present but cannot run here. Anything else — a runtime the OS
 *  killed, a first-launch unpack that lost a race with the WebView — is worth another attempt. */
const PERMANENT_CODES = new Set(["UNIMPLEMENTED", "UNAVAILABLE"])

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

/** Reads only `message` and `code`, never `stack`: this string is put on screen, and a stack would
 *  be the app's own source. An error with nothing readable in it yields an empty message rather
 *  than invented prose, and the UI leaves the detail line out entirely for that case. */
export function describeStartFailure(error: unknown): StartFailure {
  const value = (error ?? {}) as { message?: unknown; code?: unknown }
  const code = text(value.code)
  return {
    message: (text(value.message) ?? text(error) ?? code ?? "").slice(0, 300),
    permanent: !!code && PERMANENT_CODES.has(code),
  }
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"])

/** Validates what crosses the native bridge before the credentials in it are put on a request.
 *
 *  Both rules are load-bearing rather than defensive:
 *  - the host has to be loopback, so a wrong or tampered value cannot send the local password to
 *    another machine;
 *  - the password has to be present, because on Android every app on the device can reach
 *    127.0.0.1, so an unauthenticated embedded server would be an open backend rather than a
 *    private one.
 *
 *  The URL is normalised to its origin, which is the form Server.listen reports and the form
 *  ServerConnection keys are compared as.
 *
 *  This file deliberately imports nothing: it is the part of the native handshake that can be
 *  tested without a WebView or the Capacitor bridge. */
export function parseServerReady(raw: unknown): EmbeddedServer | undefined {
  if (!raw || typeof raw !== "object") return
  const value = raw as Record<string, unknown>
  const url = typeof value.url === "string" ? value.url : undefined
  const username = typeof value.username === "string" ? value.username : undefined
  const password = typeof value.password === "string" ? value.password : undefined
  if (!url || !username || !password) return
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return
  if (!LOOPBACK.has(parsed.hostname)) return
  const directory = value.defaultDirectory
  return {
    url: parsed.origin,
    username,
    password,
    defaultDirectory: typeof directory === "string" && directory.startsWith("/") ? directory : undefined,
  }
}
