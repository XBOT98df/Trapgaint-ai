import { createHash } from "node:crypto"
import { mkdtemp, mkdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect } from "bun:test"
import { Flag } from "@trapgaint-ai/core/flag/flag"
import { ConfigProvider, Effect, Layer, Option } from "effect"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import {
  HttpClient,
  HttpClientRequest,
  HttpClientResponse,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/unstable/http"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import { ServerAuth } from "../../src/server/auth"
import { authorizationRouterMiddleware } from "../../src/server/routes/instance/httpapi/middleware/authorization"
import { HttpApiApp } from "../../src/server/routes/instance/httpapi/server"
import {
  resolveUIFile,
  resolveWebUISource,
  serveDirectoryUIEffect,
  serveEmbeddedUIEffect,
  serveUIEffect,
} from "../../src/server/shared/ui"
import { testEffect } from "../lib/effect"

const testStateLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const original = {
      TRAPGAINT_SERVER_PASSWORD: Flag.TRAPGAINT_SERVER_PASSWORD,
      TRAPGAINT_SERVER_USERNAME: Flag.TRAPGAINT_SERVER_USERNAME,
      envPassword: process.env.TRAPGAINT_SERVER_PASSWORD,
      envUsername: process.env.TRAPGAINT_SERVER_USERNAME,
    }

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        Flag.TRAPGAINT_SERVER_PASSWORD = original.TRAPGAINT_SERVER_PASSWORD
        Flag.TRAPGAINT_SERVER_USERNAME = original.TRAPGAINT_SERVER_USERNAME
        restoreEnv("TRAPGAINT_SERVER_PASSWORD", original.envPassword)
        restoreEnv("TRAPGAINT_SERVER_USERNAME", original.envUsername)
      }),
    )
  }),
)

const fsUtilLayer = AppNodeBuilder.build(FSUtil.node)
const it = testEffect(Layer.mergeAll(testStateLayer, fsUtilLayer, RuntimeFlags.layer()))

function authConfigLayer(input?: { password?: string; username?: string }) {
  return ServerAuth.Config.configLayer({
    password: input?.password === undefined ? Option.none() : Option.some(input.password),
    username: input?.username ?? "trapgaint",
  })
}

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) {
    delete process.env[key]
    return
  }
  process.env[key] = value
}

function app(input?: { password?: string; username?: string }) {
  const handler = HttpRouter.toWebHandler(
    HttpApiApp.routes.pipe(
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            TRAPGAINT_SERVER_PASSWORD: input?.password,
            TRAPGAINT_SERVER_USERNAME: input?.username,
          }),
        ),
      ),
    ),
    { disableLogger: true },
  ).handler
  return {
    request(input: string | URL | Request, init?: RequestInit) {
      return Effect.promise(() =>
        Promise.resolve(
          handler(
            input instanceof Request ? input : new Request(new URL(input, "http://localhost"), init),
            HttpApiApp.context,
          ),
        ),
      )
    },
  }
}

function uiApp(input?: {
  password?: string
  username?: string
  client?: Layer.Layer<HttpClient.HttpClient>
  disableEmbeddedWebUi?: boolean
}) {
  const handler = HttpRouter.toWebHandler(
    HttpRouter.use((router) =>
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const client = yield* HttpClient.HttpClient
        const flags = yield* RuntimeFlags.Service
        yield* router.add("*", "/*", (request) =>
          serveUIEffect(request, { fs, client, disableEmbeddedWebUi: flags.disableEmbeddedWebUi }),
        )
      }),
    ).pipe(
      Layer.provide(authorizationRouterMiddleware.layer.pipe(Layer.provide(authConfigLayer(input)))),
      Layer.provide([
        fsUtilLayer,
        input?.client ?? httpClient(new Response("ui")),
        RuntimeFlags.layer({ disableEmbeddedWebUi: input?.disableEmbeddedWebUi ?? false }),
        HttpServer.layerServices,
      ]),
    ),
    { disableLogger: true },
  ).handler
  return {
    request(input: string | URL | Request, init?: RequestInit) {
      return Effect.promise(() =>
        Promise.resolve(
          handler(
            input instanceof Request ? input : new Request(new URL(input, "http://localhost"), init),
            HttpApiApp.context,
          ),
        ),
      )
    },
  }
}

function routeOrderingApp() {
  let proxiedUrl: string | undefined
  const handler = HttpRouter.toWebHandler(
    HttpRouter.use((router) =>
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const client = yield* HttpClient.HttpClient
        const flags = yield* RuntimeFlags.Service
        yield* router.add("GET", "/session/:sessionID", () =>
          Effect.succeed(HttpServerResponse.jsonUnsafe({ error: "Not Found" }, { status: 404 })),
        )
        yield* router.add("*", "/*", (request) =>
          serveUIEffect(request, { fs, client, disableEmbeddedWebUi: flags.disableEmbeddedWebUi }),
        )
      }),
    ).pipe(
      Layer.provide([
        fsUtilLayer,
        RuntimeFlags.layer({ disableEmbeddedWebUi: true }),
        httpClient(new Response("ui"), (request) => {
          proxiedUrl = request.url
        }),
        HttpServer.layerServices,
      ]),
    ),
    { disableLogger: true },
  ).handler
  return {
    proxiedUrl: () => proxiedUrl,
    request(input: string | URL | Request, init?: RequestInit) {
      return Effect.promise(() =>
        Promise.resolve(
          handler(
            input instanceof Request ? input : new Request(new URL(input, "http://localhost"), init),
            HttpApiApp.context,
          ),
        ),
      )
    },
  }
}

function httpClient(response: Response, onRequest?: (request: HttpClientRequest.HttpClientRequest) => void) {
  return Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      onRequest?.(request)
      return Effect.succeed(HttpClientResponse.fromWeb(request, response))
    }),
  )
}

function responseText(response: Response) {
  return Effect.promise(() => response.text())
}

describe("HttpApi UI fallback", () => {
  it.live("serves the web UI through the HTTP API app", () =>
    Effect.gen(function* () {
      let proxiedUrl: string | undefined

      const response = yield* uiApp({
        disableEmbeddedWebUi: true,
        client: httpClient(
          new Response("<html>trapgaint</html>", { headers: { "content-type": "text/html" } }),
          (request) => {
            proxiedUrl = request.url
          },
        ),
      }).request("/")

      expect(response.status).toBe(200)
      expect(response.headers.get("content-type")).toContain("text/html")
      expect(yield* responseText(response)).toBe("<html>trapgaint</html>")
      expect(proxiedUrl).toBe("https://app.trapgaint.studio/")
    }),
  )

  it.live("strips upstream transfer encoding headers from proxied assets", () =>
    Effect.gen(function* () {
      let proxiedUrl: string | undefined

      const response = yield* Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const client = yield* HttpClient.HttpClient
        const flags = yield* RuntimeFlags.Service
        return yield* serveUIEffect(HttpServerRequest.fromWeb(new Request("http://localhost/assets/app.js")), {
          fs,
          client,
          disableEmbeddedWebUi: flags.disableEmbeddedWebUi,
        })
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            RuntimeFlags.layer({ disableEmbeddedWebUi: true }),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) => {
                proxiedUrl = request.url
                return Effect.succeed(
                  HttpClientResponse.fromWeb(
                    request,
                    new Response("console.log('ok')", {
                      headers: {
                        "content-encoding": "br",
                        "content-length": "999",
                        "content-type": "text/javascript",
                      },
                    }),
                  ),
                )
              }),
            ),
          ),
        ),
        Effect.map(HttpServerResponse.toWeb),
      )

      expect(response.status).toBe(200)
      expect(proxiedUrl).toBe("https://app.trapgaint.studio/assets/app.js")
      expect(response.headers.get("content-encoding")).toBeNull()
      expect(response.headers.get("content-length")).not.toBe("999")
      expect(response.headers.get("content-type")).toContain("text/javascript")
      expect(yield* responseText(response)).toBe("console.log('ok')")
    }),
  )

  // Regression for #25698 (Ope): upstream `transfer-encoding: chunked` was
  // forwarded through the proxy while the proxy itself re-frames the body,
  // causing browsers to fail with `ERR_INVALID_CHUNKED_ENCODING`.
  it.live("strips upstream transfer-encoding header from proxied assets", () =>
    Effect.gen(function* () {
      const response = yield* Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const client = yield* HttpClient.HttpClient
        const flags = yield* RuntimeFlags.Service
        return yield* serveUIEffect(HttpServerRequest.fromWeb(new Request("http://localhost/")), {
          fs,
          client,
          disableEmbeddedWebUi: flags.disableEmbeddedWebUi,
        })
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            RuntimeFlags.layer({ disableEmbeddedWebUi: true }),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) =>
                Effect.succeed(
                  HttpClientResponse.fromWeb(
                    request,
                    new Response("<html>trapgaint</html>", {
                      headers: {
                        "transfer-encoding": "chunked",
                        "content-type": "text/html",
                      },
                    }),
                  ),
                ),
              ),
            ),
          ),
        ),
        Effect.map(HttpServerResponse.toWeb),
      )

      expect(response.status).toBe(200)
      expect(response.headers.get("transfer-encoding")).toBeNull()
      expect(yield* responseText(response)).toBe("<html>trapgaint</html>")
    }),
  )

  it.live("serves embedded UI assets when Bun can read them but access reports missing", () =>
    Effect.gen(function* () {
      let readPath: string | undefined

      const fs = yield* FSUtil.Service
      const response = yield* serveEmbeddedUIEffect(
        "/assets/app.js",
        {
          ...fs,
          existsSafe: () => Effect.die("embedded UI should not rely on filesystem access checks"),
          readFile: (path) => {
            readPath = path
            return path === "/$bunfs/root/assets/app.js"
              ? Effect.succeed(new TextEncoder().encode("console.log('embedded')"))
              : Effect.die(`unexpected embedded UI path: ${path}`)
          },
        },
        { "assets/app.js": "/$bunfs/root/assets/app.js" },
      ).pipe(Effect.map(HttpServerResponse.toWeb))

      expect(response.status).toBe(200)
      expect(readPath).toBe("/$bunfs/root/assets/app.js")
      expect(response.headers.get("content-type")).toContain("text/javascript")
      expect(yield* responseText(response)).toBe("console.log('embedded')")
    }),
  )

  it.live("allows embedded UI terminal wasm, blob attachments, and theme preload CSP", () =>
    Effect.gen(function* () {
      const script = 'document.documentElement.dataset.theme = "dark"'

      const fs = yield* FSUtil.Service
      const response = yield* serveEmbeddedUIEffect(
        "/",
        {
          ...fs,
          readFile: (path) => {
            return path === "/$bunfs/root/index.html"
              ? Effect.succeed(
                  new TextEncoder().encode(
                    `<html><head><script id="oc-theme-preload-script">${script}</script></head></html>`,
                  ),
                )
              : Effect.die(`unexpected embedded UI path: ${path}`)
          },
        },
        { "index.html": "/$bunfs/root/index.html" },
      ).pipe(Effect.map(HttpServerResponse.toWeb))

      const csp = response.headers.get("content-security-policy") ?? ""
      expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval'")
      expect(csp).toContain(`'sha256-${createHash("sha256").update(script).digest("base64")}'`)
      expect(csp).toContain("img-src 'self' data: https: blob:")
      expect(csp).toContain("frame-src 'self' https:;")
      expect(csp).toContain("connect-src * data: blob:")
    }),
  )

  it.live("keeps matched API routes ahead of the UI fallback", () =>
    Effect.gen(function* () {
      const server = routeOrderingApp()
      const response = yield* server.request("/session/ses_nope")

      expect(response.status).toBe(404)
      expect(server.proxiedUrl()).toBeUndefined()
    }),
  )

  it.live("requires server password for the web UI", () =>
    Effect.gen(function* () {
      const response = yield* uiApp({
        password: "secret",
        username: "trapgaint",
        disableEmbeddedWebUi: true,
      }).request("/")

      expect(response.status).toBe(401)
      expect(response.headers.get("www-authenticate")).toBe('Basic realm="Secure Area"')
    }),
  )

  it.live("accepts auth token for the web UI", () =>
    Effect.gen(function* () {
      const response = yield* uiApp({
        password: "secret",
        username: "trapgaint",
        disableEmbeddedWebUi: true,
        client: httpClient(new Response("<html>trapgaint</html>", { headers: { "content-type": "text/html" } })),
      }).request(`/?auth_token=${btoa("trapgaint:secret")}`)

      expect(response.status).toBe(200)
      expect(yield* responseText(response)).toBe("<html>trapgaint</html>")
    }),
  )

  it.live("accepts basic auth for the web UI", () =>
    Effect.gen(function* () {
      const response = yield* uiApp({
        password: "secret",
        username: "trapgaint",
        disableEmbeddedWebUi: true,
      }).request("/", {
        headers: { authorization: `Basic ${btoa("trapgaint:secret")}` },
      })

      expect(response.status).toBe(200)
    }),
  )

  it.live("accepts basic auth passwords containing colons for the web UI", () =>
    Effect.gen(function* () {
      const response = yield* uiApp({
        password: "sec:ret",
        username: "trapgaint",
        disableEmbeddedWebUi: true,
      }).request("/", {
        headers: { authorization: `Basic ${btoa("trapgaint:sec:ret")}` },
      })

      expect(response.status).toBe(200)
    }),
  )

  // Regression for #25698 (Ope): the browser fetches the PWA manifest and
  // its icons via flows that don't carry app-managed credentials (the
  // `<link rel="manifest">` request is not under page-auth control), so the
  // server returning 401 breaks PWA install. These specific public assets
  // should bypass auth.
  it.live("serves the PWA manifest without auth even when a server password is set", () =>
    Effect.gen(function* () {
      for (const path of ["/site.webmanifest", "/web-app-manifest-192x192.png", "/web-app-manifest-512x512.png"]) {
        const response = yield* uiApp({
          password: "secret",
          username: "trapgaint",
          disableEmbeddedWebUi: true,
          client: httpClient(new Response("ok")),
        }).request(path)
        expect(response.status).not.toBe(401)
      }
    }),
  )

  it.live("allows web UI preflight without auth", () =>
    Effect.gen(function* () {
      const response = yield* app({ password: "secret", username: "trapgaint" }).request("/", {
        method: "OPTIONS",
        headers: {
          origin: "http://localhost:3000",
          "access-control-request-method": "GET",
        },
      })

      expect(response.status).toBe(204)
      expect(response.headers.get("access-control-allow-origin")).toBe("http://localhost:3000")
    }),
  )
})

/** A built web UI on disk: what `bun run --cwd packages/app build` leaves behind, and what
 *  `TRAPGAINT_WEB_UI_DIR` points at. `outside.txt` sits beside the root, as the thing a traversal
 *  would be reaching for. */
async function builtUI(html = "<html><body>local</body></html>") {
  const root = await mkdtemp(join(tmpdir(), "trapgaint-web-ui-"))
  const dir = join(root, "dist")
  await mkdir(join(dir, "assets"), { recursive: true })
  await writeFile(join(dir, "index.html"), html)
  await writeFile(join(dir, "assets", "app.js"), "console.log('local')")
  await writeFile(join(root, "outside.txt"), "not yours")
  return { root, dir }
}

describe("web UI served from a directory", () => {
  it.live("rejects request paths that leave the root", () =>
    Effect.gen(function* () {
      const dir = "/srv/ui"
      for (const path of [
        "/../outside.txt",
        "/assets/../../outside.txt",
        "/%2e%2e/outside.txt",
        "/..%2foutside.txt",
        "/%00",
      ]) {
        expect(resolveUIFile(dir, path), path).toBeUndefined()
      }
      // A malformed escape is not a file name either.
      expect(resolveUIFile(dir, "/%zz")).toBeUndefined()
      // The root itself is not a file, and neither is the empty path.
      expect(resolveUIFile(dir, "/")).toBeUndefined()
      expect(resolveUIFile(dir, "/.")).toBeUndefined()
      // Ordinary paths still resolve, including ones that climb and come back.
      expect(resolveUIFile(dir, "/assets/app.js")).toBe(join(dir, "assets", "app.js"))
      expect(resolveUIFile(dir, "/assets/../index.html")).toBe(join(dir, "index.html"))
    }),
  )

  it.live("serves files out of the directory", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const { dir } = yield* Effect.promise(() => builtUI())

      const asset = yield* serveDirectoryUIEffect("/assets/app.js", fs, dir).pipe(Effect.map(HttpServerResponse.toWeb))
      expect(asset.status).toBe(200)
      expect(asset.headers.get("content-type")).toContain("text/javascript")
      expect(yield* responseText(asset)).toBe("console.log('local')")

      const index = yield* serveDirectoryUIEffect("/", fs, dir).pipe(Effect.map(HttpServerResponse.toWeb))
      expect(index.status).toBe(200)
      expect(index.headers.get("content-type")).toContain("text/html")
      expect(yield* responseText(index)).toBe("<html><body>local</body></html>")
    }),
  )

  // Parity with the embedded map, which answers every miss with its own `index.html` so the client
  // router — not the server — decides what `/session/ses_123` means.
  it.live("falls back to index.html for deep links, missing files, and directories", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const { dir } = yield* Effect.promise(() => builtUI())

      for (const path of ["/session/ses_123", "/nope.js", "/assets", "/assets/"]) {
        const response = yield* serveDirectoryUIEffect(path, fs, dir).pipe(Effect.map(HttpServerResponse.toWeb))
        expect(response.status, path).toBe(200)
        expect(response.headers.get("content-type"), path).toContain("text/html")
        expect(yield* responseText(response), path).toBe("<html><body>local</body></html>")
      }
    }),
  )

  it.live("answers traversal attempts with index.html rather than the file above the root", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const { dir } = yield* Effect.promise(() => builtUI())

      for (const path of ["/../outside.txt", "/assets/../../outside.txt", "/%2e%2e/outside.txt"]) {
        const response = yield* serveDirectoryUIEffect(path, fs, dir).pipe(Effect.map(HttpServerResponse.toWeb))
        const body = yield* responseText(response)
        expect(body, path).toBe("<html><body>local</body></html>")
        expect(body, path).not.toContain("not yours")
      }
    }),
  )

  it.live("carries the theme-preload CSP hash from the local index.html", () =>
    Effect.gen(function* () {
      const script = 'document.documentElement.dataset.theme = "dark"'
      const fs = yield* FSUtil.Service
      const { dir } = yield* Effect.promise(() =>
        builtUI(`<html><head><script id="oc-theme-preload-script">${script}</script></head></html>`),
      )

      const response = yield* serveDirectoryUIEffect("/", fs, dir).pipe(Effect.map(HttpServerResponse.toWeb))
      const csp = response.headers.get("content-security-policy") ?? ""
      expect(csp).toContain(`'sha256-${createHash("sha256").update(script).digest("base64")}'`)
    }),
  )

  // Only reachable if the build directory loses its index.html while the server is running:
  // `resolveWebUISource` will not pick a directory that has none.
  it.live("404s when the directory has no index.html to fall back to", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const { root } = yield* Effect.promise(() => builtUI())

      const response = yield* serveDirectoryUIEffect("/", fs, join(root, "empty")).pipe(
        Effect.map(HttpServerResponse.toWeb),
      )
      expect(response.status).toBe(404)
    }),
  )

  it.live("prefers an explicitly configured directory over everything else", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const { dir } = yield* Effect.promise(() => builtUI())

      const source = yield* resolveWebUISource(fs, { disableEmbeddedWebUi: false, webUiDir: dir })
      expect(source).toEqual({ kind: "directory", dir })

      // The configured path is resolved, not used verbatim.
      const relative = yield* resolveWebUISource(fs, {
        disableEmbeddedWebUi: false,
        webUiDir: join(dir, "assets", ".."),
      })
      expect(relative).toEqual({ kind: "directory", dir })
    }),
  )

  it.live("ignores a configured directory that holds no index.html", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const { root } = yield* Effect.promise(() => builtUI())

      // Whether the fallback is the embedded map, this checkout's `packages/app/dist`, or the
      // upstream proxy depends on how the tests are run; that it is not this directory does not.
      const source = yield* resolveWebUISource(fs, { disableEmbeddedWebUi: false, webUiDir: root })
      expect(source.kind === "directory" && source.dir === root).toBe(false)
    }),
  )

  it.live("serves no UI of its own when embedded UI is disabled", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const { dir } = yield* Effect.promise(() => builtUI())

      const source = yield* resolveWebUISource(fs, { disableEmbeddedWebUi: true, webUiDir: dir })
      expect(source).toEqual({ kind: "upstream" })
    }),
  )

  it.live("serves the local build instead of proxying the hosted app", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const { dir } = yield* Effect.promise(() => builtUI())

      const response = yield* serveUIEffect(HttpServerRequest.fromWeb(new Request("http://localhost/assets/app.js")), {
        fs,
        client: HttpClient.make(() => Effect.die("the local build should not be proxied")),
        disableEmbeddedWebUi: false,
        webUiDir: dir,
      }).pipe(Effect.map(HttpServerResponse.toWeb))

      expect(response.status).toBe(200)
      expect(yield* responseText(response)).toBe("console.log('local')")
    }),
  )
})
