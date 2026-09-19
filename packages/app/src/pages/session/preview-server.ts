/**
 * A local address the agent's own commands printed, offered to the preview panel.
 *
 * Dev servers announce themselves in their output — `Local: http://localhost:5173/`,
 * `listening on http://127.0.0.1:3000` — so the transcript already knows where the app
 * is running. This module turns that text back into addresses; nothing here touches the
 * DOM or the store so it stays testable.
 */
export type PreviewServer = {
  /** The full address, loopback host normalized. */
  url: string
  /** `scheme://host:port`, the identity used for dedupe and for auto-open. */
  origin: string
  /** When the command that printed it started, so the newest server wins. */
  at: number
}

/* Loopback only. A remote host in the output is somebody else's machine and never
   something we should quietly load in a frame. `0.0.0.0` and `[::]` are wildcards a
   server prints when it binds every interface; they are reachable as localhost.

   The trailing lookahead is what makes the host end where the name ends: `localhost` and
   `127.0.0.1` are prefixes of hostnames somebody else controls, and without it a printed
   `http://localhost.evil.com:3000` would be truncated to a match on `http://localhost`
   and offered as a server this session had started. */
const LOOPBACK =
  /\bhttps?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[[0-9a-fA-F:]+\]|::1)(?![\w.-])(?::\d{1,5})?(?:\/[^\s"'`<>()[\]{}]*)?/g

/* The hosts the panel will load, after `normalizePreviewUrl` has folded the wildcards
   into `localhost`. `URL.hostname` keeps the brackets on an IPv6 literal. */
const LOOPBACK_HOST = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i

/* Output rarely ends a URL cleanly: it lands inside a sentence, a log prefix, or a
   quoted string. Trim what punctuation cannot start a path segment. */
const TRAILING = /[.,;:!?'"”’)\]}>]+$/

const WILDCARD_HOSTS = new Set(["0.0.0.0", "[::]", "[0.0.0.0]"])

function normalizeHost(url: URL) {
  const host = url.hostname.toLowerCase()
  if (WILDCARD_HOSTS.has(host) || host === "::" || host === "[::]") return "localhost"
  if (host === "::1") return "[::1]"
  return host
}

/** Parse one candidate into a canonical address, or nothing if it will not load. */
export function normalizePreviewUrl(value: string): string | undefined {
  const trimmed = value.trim().replace(TRAILING, "")
  if (!trimmed) return
  /* A bare `localhost:3000` or `:3000` is what people type into the address bar. */
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `http://${trimmed.startsWith(":") ? `localhost${trimmed}` : trimmed}`
  if (!URL.canParse(withScheme)) return
  const url = new URL(withScheme)
  if (url.protocol !== "http:" && url.protocol !== "https:") return
  url.hostname = normalizeHost(url)
  url.hash = ""
  /* `http://localhost:5173` and `http://localhost:5173/` are the same server. */
  if (url.pathname === "/" && !url.search) return `${url.protocol}//${url.host}`
  return url.toString()
}

/**
 * The address if the panel is allowed to frame it, otherwise nothing.
 *
 * The one access rule the preview has, kept separate from parsing because the rule has to
 * hold however the address arrived. Detection already refuses a remote host, but the
 * address line parses whatever is typed — so this is what stops a hand-typed
 * `example.com` from loading in a panel whose whole contract is the server this session
 * started.
 */
export function previewUrlAllowed(value: string): string | undefined {
  const url = normalizePreviewUrl(value)
  if (!url) return
  return LOOPBACK_HOST.test(new URL(url).hostname) ? url : undefined
}

/** Every loopback address in a chunk of command output, in the order it appears. */

export function extractPreviewUrls(text: string): string[] {
  if (!text) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const match of text.matchAll(LOOPBACK)) {
    const url = normalizePreviewUrl(match[0])
    if (!url || seen.has(url)) continue
    seen.add(url)
    result.push(url)
  }
  return result
}

export type PreviewServerSource = {
  /** Command line and output to scan. */
  text: string
  /** When the command ran. */
  at: number
}

export type CollectPreviewServersOptions = {
  /** Origins to ignore — the app's own server, so the panel never frames itself. */
  exclude?: string[]
  /** How many servers to keep; the newest survive. */
  limit?: number
}

/**
 * Fold command output into the address list the panel offers, newest first.
 *
 * One entry per origin: a dev server that restarts prints its address again, and a
 * long-lived server prints it on every hot reload. The newest sighting of an origin
 * carries the list position and the path.
 */
export function collectPreviewServers(
  sources: PreviewServerSource[],
  options?: CollectPreviewServersOptions,
): PreviewServer[] {
  const exclude = new Set(
    options?.exclude?.flatMap((value) => {
      const url = normalizePreviewUrl(value)
      return url ? [new URL(url).origin] : []
    }),
  )
  const byOrigin = new Map<string, PreviewServer>()

  for (const source of sources) {
    for (const url of extractPreviewUrls(source.text)) {
      const origin = new URL(url).origin
      if (exclude.has(origin)) continue
      const current = byOrigin.get(origin)
      if (current && current.at > source.at) continue
      byOrigin.set(origin, { url, origin, at: source.at })
    }
  }

  const all = [...byOrigin.values()].sort((a, b) => b.at - a.at)
  const limit = options?.limit ?? 8
  return all.slice(0, limit)
}

/* The tools whose output is worth reading. Anything else the agent runs does not start
   a server. */
const SHELL_TOOLS = new Set(["bash", "shell"])

/* The launch tool announces its address in metadata rather than stdout: it starts the
   dev server itself instead of through a shell, so there is no command output to scan.
   Its `origin` is the loopback URL the panel should load. */
const LAUNCH_TOOL = "preview_start"

/* A dev server announces itself in its first lines and then logs every request, so a
   long-running one can hold megabytes we would rescan on each streamed chunk. Read a
   window from each end: the head has the banner, the tail has a restart. */
const SCAN_LIMIT = 8_000

function scanWindow(text: string) {
  if (text.length <= SCAN_LIMIT) return text
  const half = SCAN_LIMIT / 2
  return `${text.slice(0, half)}\n${text.slice(-half)}`
}

/** The shape this module needs from a transcript part; the SDK's `Part` satisfies it. */
export type PreviewSourcePart = {
  type: string
  tool?: string
  state?: {
    status?: string
    input?: Record<string, unknown>
    output?: string
    metadata?: Record<string, unknown>
    time?: { start?: number }
  }
}

/**
 * The address a tool call points the panel at, or nothing if it holds none.
 *
 * Two shapes carry one:
 * - A shell tool prints its address in output. A running command has no `output` yet —
 *   its bytes arrive in `state.metadata.output`, which is exactly where a dev server
 *   that is still up prints its address.
 * - The `preview_start` launch tool starts the server itself, so there is no command
 *   output; it reports the address in `state.metadata.origin` (see
 *   `PreviewShared.common`). Handed back as the text to scan, it flows through the same
 *   loopback parsing and dedupe as any printed address.
 */
export function previewSourceFromPart(part: PreviewSourcePart): PreviewServerSource | undefined {
  if (part.type !== "tool" || !part.tool) return
  const state = part.state
  if (!state) return

  if (part.tool === LAUNCH_TOOL) {
    const origin = typeof state.metadata?.origin === "string" ? state.metadata.origin : ""
    if (!origin.trim()) return
    return { text: origin, at: state.time?.start ?? 0 }
  }

  if (!SHELL_TOOLS.has(part.tool)) return
  const command = typeof state.input?.command === "string" ? state.input.command : ""
  const live = typeof state.metadata?.output === "string" ? state.metadata.output : ""
  const output = typeof state.output === "string" ? state.output : ""
  const text = `${command}\n${scanWindow(live || output)}`
  if (!text.trim()) return
  return { text, at: state.time?.start ?? 0 }
}
