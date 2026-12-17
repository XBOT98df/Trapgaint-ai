import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Effect, Stream } from "effect"
import { HttpBody, HttpClient, HttpClientRequest, HttpServerRequest, HttpServerResponse } from "effect/unstable/http"
import { createHash } from "node:crypto"
import { join, resolve as resolvePath } from "node:path"
import { fileURLToPath } from "node:url"
import { ProxyUtil } from "../proxy-util"

let embeddedUIPromise: Promise<Record<string, string> | null> | undefined

export const UI_UPSTREAM = new URL("https://app.trapgaint.studio")

export const csp = (hash = "") =>
  `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'${hash ? ` 'sha256-${hash}'` : ""}; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: blob:; font-src 'self' data:; media-src 'self' data:; frame-src 'self' https:; connect-src * data: blob:`
export const DEFAULT_CSP = csp()

export function themePreloadHash(body: string) {
  return body.match(/<script\b(?![^>]*\bsrc\s*=)[^>]*\bid=(['"])oc-theme-preload-script\1[^>]*>([\s\S]*?)<\/script>/i)
}

export function cspForHtml(body: string) {
  const match = themePreloadHash(body)
  return csp(match ? createHash("sha256").update(match[2]).digest("base64") : "")
}

function requestBody(request: HttpServerRequest.HttpServerRequest) {
  if (request.method === "GET" || request.method === "HEAD") return HttpBody.empty
  const len = request.headers["content-length"]
  return HttpBody.stream(request.stream, request.headers["content-type"], len === undefined ? undefined : Number(len))
}

function proxyResponseHeaders(headers: Record<string, string>) {
  const result = new Headers(headers)
  // FetchHttpClient exposes decoded response bodies, so forwarding upstream
  // transfer metadata makes browsers decode already-decoded assets again.
  result.delete("content-encoding")
  result.delete("content-length")
  result.delete("transfer-encoding")
  return result
}

export function upstreamURL(path: string) {
  return new URL(path, UI_UPSTREAM).toString()
}

export function embeddedUI(disableEmbeddedWebUi: boolean) {
  if (disableEmbeddedWebUi) return Promise.resolve(null)
  return (embeddedUIPromise ??=
    // @ts-expect-error - generated file at build time
    import("trapgaint-web-ui.gen.ts").then((module) => module.default as Record<string, string>).catch(() => null))
}

function notFound() {
  return HttpServerResponse.jsonUnsafe({ error: "Not Found" }, { status: 404 })
}

function embeddedUIResponse(file: string, body: Uint8Array) {
  const mime = FSUtil.mimeType(file)
  const headers = new Headers({ "content-type": mime })
  if (mime.startsWith("text/html")) {
    headers.set("content-security-policy", cspForHtml(new TextDecoder().decode(body)))
  }
  return HttpServerResponse.raw(body, { headers })
}

export function serveEmbeddedUIEffect(
  requestPath: string,
  fs: FSUtil.Interface,
  embeddedWebUI: Record<string, string>,
) {
  const file = embeddedWebUI[requestPath.replace(/^\//, "")] ?? embeddedWebUI["index.html"] ?? null
  if (!file) return Effect.succeed(notFound())

  return fs.readFile(file).pipe(
    Effect.map((body) => embeddedUIResponse(file, body)),
    Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(notFound())),
  )
}

/** Where a web UI built from this checkout lands — `packages/app/dist`, four directories up from
 *  `packages/trapgaint/src/server/shared`.
 *
 *  Only ever a hit when running from source. The embedded file map is generated into the compiled
 *  binary and does not exist in the tree (`script/build.ts` passes it to `Bun.build`'s `files`), so
 *  from source {@link embeddedUI} resolves to null and every request for the UI used to be proxied
 *  to {@link UI_UPSTREAM} — a developer's own changes to `packages/app` were invisible in web mode,
 *  and a self-hoster's browser fetched the whole application from a third party while their agent
 *  ran locally. Serving the local build closes both. In the binary this path resolves inside
 *  `/$bunfs/root`, where there is no such directory, which is exactly when the map is present. */
const sourceUIDir = (() => {
  try {
    return fileURLToPath(new URL("../../../../app/dist", import.meta.url))
  } catch {
    return undefined
  }
})()

/** Map a request path onto a file inside `dir`, or `undefined` when it does not name one.
 *
 *  The embedded map never needed this: it is a fixed table of the files the build put into it, so
 *  a request for `../../../etc/passwd` simply missed. A directory is not a table — `resolve` will
 *  walk out of it as asked — so the result is checked against the root before anything reads it. */
export function resolveUIFile(dir: string, requestPath: string) {
  const decoded = (() => {
    try {
      return decodeURIComponent(requestPath)
    } catch {
      return undefined
    }
  })()
  if (decoded === undefined) return undefined
  if (decoded.includes("\0")) return undefined
  const relative = decoded.replace(/^\/+/, "")
  if (!relative) return undefined
  const candidate = resolvePath(dir, relative)
  if (candidate === dir) return undefined
  if (!FSUtil.contains(dir, candidate)) return undefined
  return candidate
}

/** Serve the UI out of a directory, falling back to `index.html` for anything that is not a file
 *  in it — the same single-page behaviour as the embedded map, which answers every miss with its
 *  own `index.html` so a deep link like `/session/ses_123` reaches the router. */
export function serveDirectoryUIEffect(requestPath: string, fs: FSUtil.Interface, dir: string) {
  const index = join(dir, "index.html")
  const read = (path: string) => fs.readFile(path).pipe(Effect.map((body) => embeddedUIResponse(path, body)))
  const fallback = () => read(index).pipe(Effect.catch(() => Effect.succeed(notFound())))
  const file = resolveUIFile(dir, requestPath)
  if (!file || file === index) return fallback()
  // A path that names a directory rather than a file fails here too (EISDIR, not NotFound), which
  // is why this catches the error channel rather than one reason of it.
  return read(file).pipe(Effect.catch(() => fallback()))
}

export type WebUISource =
  | { kind: "embedded"; files: Record<string, string> }
  | { kind: "directory"; dir: string }
  | { kind: "upstream" }

/** Which build of the web UI this server will hand a browser, in precedence order:
 *
 *  1. `TRAPGAINT_WEB_UI_DIR`, when it holds an `index.html`. An operator who names a directory
 *     means it, so it outranks whatever the binary happens to carry.
 *  2. The file map embedded at build time — the normal answer for a released binary.
 *  3. `packages/app/dist` next to this source tree, for anyone running from a checkout.
 *  4. {@link UI_UPSTREAM}, proxied, when there is no local build to serve.
 *
 *  `disableEmbeddedWebUi` skips 1-3: it means "this server serves no UI of its own", which is what
 *  the desktop shell sets it for — Electron loads its own renderer. */
export function resolveWebUISource(
  fs: FSUtil.Interface,
  options: { disableEmbeddedWebUi: boolean; webUiDir?: string | undefined },
): Effect.Effect<WebUISource> {
  return Effect.gen(function* () {
    if (options.disableEmbeddedWebUi) return { kind: "upstream" } as const
    if (options.webUiDir) {
      const dir = resolvePath(options.webUiDir)
      if (yield* fs.existsSafe(join(dir, "index.html"))) return { kind: "directory", dir } as const
    }
    const files = yield* Effect.promise(() => embeddedUI(false))
    if (files) return { kind: "embedded", files } as const
    if (sourceUIDir && (yield* fs.existsSafe(join(sourceUIDir, "index.html"))))
      return { kind: "directory", dir: sourceUIDir } as const
    return { kind: "upstream" } as const
  })
}

export function serveUIEffect(
  request: HttpServerRequest.HttpServerRequest,
  services: {
    fs: FSUtil.Interface
    client: HttpClient.HttpClient
    disableEmbeddedWebUi: boolean
    webUiDir?: string | undefined
  },
) {
  return Effect.gen(function* () {
    const path = new URL(request.url, "http://localhost").pathname
    const source = yield* resolveWebUISource(services.fs, services)

    if (source.kind === "embedded") return yield* serveEmbeddedUIEffect(path, services.fs, source.files)
    if (source.kind === "directory") return yield* serveDirectoryUIEffect(path, services.fs, source.dir)

    const response = yield* services.client.execute(
      HttpClientRequest.make(request.method)(upstreamURL(path), {
        headers: ProxyUtil.headers(request.headers, { host: UI_UPSTREAM.host }),
        body: requestBody(request),
      }),
    )
    const headers = proxyResponseHeaders(response.headers)

    if (response.headers["content-type"]?.includes("text/html")) {
      const body = yield* response.text
      headers.set("Content-Security-Policy", cspForHtml(body))
      return HttpServerResponse.text(body, { status: response.status, headers })
    }

    headers.set("Content-Security-Policy", csp())
    return HttpServerResponse.stream(response.stream.pipe(Stream.catchCause(() => Stream.empty)), {
      status: response.status,
      headers,
    })
  })
}
