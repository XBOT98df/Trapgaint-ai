import { Page } from "./page"
import { PreviewChromium } from "./browser"
import { PreviewServer } from "./dev-server"
import { PreviewBrowser } from "./locate"

/**
 * Everything currently previewing, and the seam the desktop app plugs into.
 *
 * Scoped by `owner` — the chat session that started it — for the reason
 * `unified-exec.ts` documents: without it a `serverId` is a bearer token another
 * session could guess, and `preview_eval` against someone else's page is
 * arbitrary code execution in a browser they are logged into. Lookups by an id
 * that belongs to another owner behave exactly like lookups of an id that never
 * existed.
 */

const MAX_PREVIEWS = 4

export type Preview = {
  readonly id: string
  readonly owner: string
  readonly name: string
  readonly origin: string
  readonly cwd: string
  /** Absent when the configuration only attaches to a server someone else runs. */
  readonly server?: PreviewServer.Started
  readonly page: Page
  readonly startedAt: number
  readonly dispose: () => Promise<void>
}

/**
 * How a page gets opened. The CLI launches its own headless Chromium; the desktop
 * app replaces this with one backed by a hidden `WebContentsView` in the main
 * process (see remote-backend.ts / preview-host.ts). The tools drive that view over
 * CDP; what the user watches is the app's docked preview panel — an iframe on the
 * same loopback origin — not this window.
 */
export interface Backend {
  readonly kind: string
  open(input: { readonly origin: string }): Promise<{ readonly page: Page; readonly dispose: () => Promise<void> }>
}

/** The default: our own headless Chromium, found on disk rather than downloaded. */
const chromium: Backend = {
  kind: "chromium",
  async open() {
    const found = PreviewBrowser.find()
    if (!found) throw new Error(PreviewBrowser.missingMessage())
    const launched = await PreviewChromium.launch({ executable: found.path })
    try {
      const { sessionID } = await PreviewChromium.attach(launched.connection)
      const page = await Page.open({
        send: (method, params) => launched.connection.send(method, params, sessionID),
        on: (method, handler) =>
          launched.connection.on(method, (params, from) => {
            if (from === undefined || from === sessionID) handler(params)
          }),
      })
      return {
        page,
        dispose: async () => {
          page.dispose()
          await PreviewChromium.dispose(launched)
        },
      }
    } catch (cause) {
      await PreviewChromium.dispose(launched)
      throw cause
    }
  },
}

let backend: Backend = chromium

/** Called once by the desktop main process at startup. */
export function setBackend(next: Backend) {
  backend = next
}

export function currentBackend() {
  return backend
}

const previews = new Map<string, Preview>()
let counter = 0
let installed = false

/** A dev server the CLI started must not outlive the CLI. */
function installCleanup() {
  if (installed) return
  installed = true
  process.once("exit", () => {
    for (const preview of previews.values()) {
      if (preview.server && !preview.server.state.done) PreviewChromium.kill(preview.server.child)
    }
  })
}

export function owned(owner: string) {
  return Array.from(previews.values()).filter((preview) => preview.owner === owner)
}

/** `undefined` for another owner's id, exactly as for one that never existed. */
export function lookup(owner: string, id: string) {
  const preview = previews.get(id)
  return preview && preview.owner === owner ? preview : undefined
}

/** Reuse is the documented behaviour of `preview_start`: same name, same preview. */
export function byName(owner: string, name: string) {
  return owned(owner).find((preview) => preview.name === name)
}

export function add(input: Omit<Preview, "id" | "startedAt">) {
  installCleanup()
  counter += 1
  const id = `p${counter}`
  const preview: Preview = { ...input, id, startedAt: Date.now() }
  previews.set(id, preview)
  return preview
}

export function atCapacity(owner: string) {
  return owned(owner).length >= MAX_PREVIEWS
}

export const capacity = MAX_PREVIEWS

export async function remove(preview: Preview) {
  previews.delete(preview.id)
  await preview.dispose().catch(() => {})
}

/** Test seam: drop everything without waiting on real processes. */
export function reset() {
  previews.clear()
  counter = 0
  backend = chromium
}

export function describe(preview: Preview) {
  const age = Math.round((Date.now() - preview.startedAt) / 1000)
  const state = preview.server ? (preview.server.state.done ? "exited" : "running") : "attached"
  const viewport = preview.page.viewport
  const size = viewport ? `${viewport.width}x${viewport.height}${viewport.mobile ? " mobile" : ""}` : "host size"
  return `${preview.id}\t${preview.name}\t${state}, ${age}s old\t${preview.origin}\t${size}`
}

export function listing(owner: string) {
  const mine = owned(owner)
  if (mine.length === 0) return "No previews are running."
  return ["serverId\tname\tstate\torigin\tviewport", ...mine.map(describe)].join("\n")
}

export * as PreviewState from "./state"
