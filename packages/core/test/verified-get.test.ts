import { describe, expect } from "bun:test"
import { Effect, Fiber } from "effect"
import {
  FetchHttpClient,
  HttpClient,
  HttpClientError,
  HttpClientRequest,
  HttpClientResponse,
} from "effect/unstable/http"
import { makeVerifiedGet } from "@trapgaint-ai/core/verified-get"
import { it } from "./lib/effect"

const issuer = Object.assign(new Error("missing issuer"), { code: "UNABLE_TO_GET_ISSUER_CERT_LOCALLY" })
const failure = (cause: unknown = issuer) =>
  HttpClient.make((request) =>
    Effect.fail(
      new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request, cause }) }),
    ),
  )
const req = HttpClientRequest.get("https://example.com/document?token=fixture", {
  headers: { range: "bytes=0-2", "if-range": '"version"', "accept-encoding": "identity" },
})
const bytes = Buffer.from([0, 127, 255])
const output = Buffer.concat([
  Buffer.from('HTTP/2 206 \r\nContent-Range: bytes 0-2/10\r\nETag: "version"\r\n\r\n'),
  bytes,
  Buffer.from("|3"),
])

type Invocation = Parameters<Parameters<typeof makeVerifiedGet>[1]>[0]

describe("verifiedGet", () => {
  it.live("returns ordinary HTTP results and never replays unrelated failures", () =>
    Effect.gen(function* () {
      const calls: string[] = []
      const get = makeVerifiedGet("darwin", async (input) => {
        calls.push(input.config)
        return output
      })
      const client = HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response("ok"))),
      )
      const response = yield* get(client, req, 3)
      expect(yield* response.text).toBe("ok")
      for (const code of ["CERT_HAS_EXPIRED", "ERR_TLS_CERT_ALTNAME_INVALID", "ECONNRESET"]) {
        const cause = Object.assign(new Error("unrelated"), { code })
        const error = yield* get(failure(cause), req, 3).pipe(Effect.flip)
        expect(error.reason).toMatchObject({ _tag: "TransportError", cause })
      }
      expect(calls).toEqual([])
    }),
  )

  it.live("restricts retries to anonymous GETs on supported hosts", () =>
    Effect.gen(function* () {
      const calls: string[] = []
      const run = async (input: Invocation) => {
        calls.push(input.config)
        return output
      }
      const get = makeVerifiedGet("darwin", run)
      const client = failure()
      for (const platform of ["linux", "android", "freebsd"] as const) {
        yield* makeVerifiedGet(platform, run)(client, req, 3).pipe(Effect.flip)
      }
      for (const root of [undefined, "", "C:\\project", "\\\\remote\\share", "C:\\Windows\\..\\project"]) {
        yield* makeVerifiedGet("win32", run, root)(client, req, 3).pipe(Effect.flip)
      }
      for (const limit of [0, -1, 1.5, Infinity, 32 * 1024 * 1024 + 1]) {
        yield* get(client, req, limit).pipe(Effect.flip)
      }
      for (const request of [
        HttpClientRequest.post(req.url),
        HttpClientRequest.get("http://example.com/document"),
        HttpClientRequest.get("https://user:pass@example.com/document"),
        HttpClientRequest.setHeader(req, "authorization", "Bearer fixture"),
        HttpClientRequest.setHeader(req, "cookie", "a=fixture"),
        HttpClientRequest.setHeader(req, "x-api-key", "fixture"),
        HttpClientRequest.setHeader(req, "user-agent", "bad\nurl=escaped"),
      ])
        yield* get(client, request, 3).pipe(Effect.flip)
      yield* get(client, req, 3).pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { credentials: "include" }),
        Effect.flip,
      )
      yield* get(client, req, 3).pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { headers: { authorization: "fixture" } }),
        Effect.flip,
      )
      const withAuth = HttpClient.mapRequest(client, HttpClientRequest.setHeader("authorization", "fixture"))
      yield* get(withAuth, req, 3).pipe(Effect.flip)
      expect(calls).toEqual([])
    }),
  )

  it.live("keeps URLs out of process arguments and preserves range headers and binary data", () =>
    Effect.gen(function* () {
      const calls: Invocation[] = []
      const get = makeVerifiedGet("darwin", async (input) => {
        calls.push(input)
        return output
      })
      for (const cause of [issuer, new TypeError("fetch failed", { cause: issuer })]) {
        const response = yield* get(failure(cause), req, 3)
        expect(response.status).toBe(206)
        expect(response.headers["content-range"]).toBe("bytes 0-2/10")
        expect(response.headers.etag).toBe('"version"')
        expect(Buffer.from(yield* response.arrayBuffer)).toEqual(bytes)
      }
      expect(calls).toHaveLength(2)
      const first = calls[0]!
      expect(first.executable).toBe("/usr/bin/curl")
      expect(first.options).toMatchObject({ shell: false, cwd: "/usr/bin", env: {} })
      expect(first.args[0]).toBe("-q")
      expect(first.args.join(" ")).toContain("--proto =https")
      expect(first.args.join(" ")).toContain("--max-filesize 3")
      expect(first.args.join(" ")).toContain("--config -")
      expect(first.args.join(" ")).not.toMatch(/fixture|example|--insecure|--location| -k| -L/)
      expect(first.args).toContain("--include")
      expect(first.args).toContain("|%{size_download}")
      expect(first.args.join(" ")).not.toContain("header_json")
      expect(first.config).toContain(JSON.stringify(req.url))
      expect(first.config).toContain(JSON.stringify('if-range: "version"'))
      expect(first.config).toContain("range: bytes=0-2")
    }),
  )

  it.live("uses only the built-in Windows curl with bounded output and no console window", () =>
    Effect.gen(function* () {
      const calls: Invocation[] = []
      const get = makeVerifiedGet(
        "win32",
        async (input) => {
          calls.push(input)
          return output
        },
        "c:\\WINDOWS",
      )
      const response = yield* get(failure(), req, 3)
      expect(Buffer.from(yield* response.arrayBuffer)).toEqual(bytes)
      expect(calls).toHaveLength(1)
      expect(calls[0]?.executable).toBe("C:\\Windows\\System32\\curl.exe")
      expect(calls[0]?.options).toMatchObject({
        cwd: "C:\\Windows\\System32",
        windowsHide: true,
        shell: false,
        killSignal: "SIGKILL",
        timeout: 16_000,
        maxBuffer: 3 + 128 * 1024 + 32,
      })
      expect(calls[0]?.options.env).toEqual({ SystemRoot: "C:\\Windows" })
      expect(calls[0]?.args.join(" ")).not.toMatch(/fixture|example|--insecure|--location| -k| -L/)
      yield* get(failure(), HttpClientRequest.setHeader(req, "cookie", "session=fixture"), 3).pipe(Effect.flip)
      expect(calls).toHaveLength(1)
    }),
  )

  it.live("parses interim responses without treating binary content as new headers", () =>
    Effect.gen(function* () {
      const binary = Buffer.from("\r\n\r\nHTTP/1.1 404 Not Found\r\n\r\n|123\0\n")
      const get = makeVerifiedGet("darwin", async () =>
        Buffer.concat([
          Buffer.from(
            "HTTP/1.1 103 Early Hints\r\nLink: </file>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\n\r\n",
          ),
          binary,
          Buffer.from("|" + binary.length + ".000"),
        ]),
      )
      const result = yield* get(failure(), req, binary.length)
      expect(result.status).toBe(200)
      expect(result.headers.link).toBeUndefined()
      expect(Buffer.from(yield* result.arrayBuffer)).toEqual(binary)
    }),
  )

  it.live("returns redirects for separate approval and preserves original failures on invalid transport data", () =>
    Effect.gen(function* () {
      const redirect = makeVerifiedGet("darwin", async () =>
        Buffer.from("HTTP/1.1 302 Found\r\nLocation: /new\r\n\r\n|0"),
      )
      const response = yield* redirect(failure(), req, 3)
      expect(response.status).toBe(302)
      expect(response.headers.location).toBe("/new")
      for (const run of [
        async () => output,
        async () => Buffer.from("HTTP/1.1 200 OK\r\ninvalid\r\n\r\n|0"),
        async () => Buffer.from("HTTP/1.1 200 OK\r\n\r\na|2"),
        async () => Buffer.from("HTTP/1.1 200 OK\r\nX-Header: " + "a".repeat(128 * 1024) + "\r\n\r\n|0"),
        async () => Promise.reject(new Error("private process details")),
      ]) {
        const error = yield* makeVerifiedGet("darwin", run)(failure(), req, 2).pipe(Effect.flip)
        expect(error.reason).toMatchObject({ _tag: "TransportError", cause: issuer })
      }
    }),
  )

  it.live("aborts the fallback process when interrupted", () =>
    Effect.gen(function* () {
      const started = Promise.withResolvers<AbortSignal>()
      const get = makeVerifiedGet(
        "darwin",
        (input) =>
          new Promise((_, reject) => {
            const signal = input.options.signal!
            signal.addEventListener("abort", () => reject(signal.reason), { once: true })
            started.resolve(signal)
          }),
      )
      const fiber = yield* get(failure(), req, 3).pipe(Effect.forkChild)
      const signal = yield* Effect.promise(() => started.promise)
      yield* Fiber.interrupt(fiber)
      expect(signal.aborted).toBe(true)
    }),
  )
})
