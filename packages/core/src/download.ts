import { Effect, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/unstable/http"
import { verifiedGet } from "./verified-get"

const limit = 32 * 1024 * 1024
const chunkSize = 512 * 1024
const tooLarge = () => new Error("Download exceeds the 32 MiB limit")
class Interrupted extends Error {}

// Fetch one validated interval at a time. A failed response is never appended to the file.
export function download<E>(url: string, authorize: (target: string) => Effect.Effect<void, E>) {
  return Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient
    const chunks: Uint8Array[] = []
    let target = url
    let offset = 0
    let total: number | undefined
    let validator: string | undefined
    let range = true
    let redirects = 0
    let approved: string | undefined
    let remaining = 120_000
    for (let attempt = 0; attempt < 128; attempt++) {
      const parsed = URL.parse(target)
      if (!parsed || !["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
        return yield* Effect.fail(new Error("Expected an HTTP or HTTPS file URL without credentials"))
      }
      parsed.hash = ""
      target = parsed.href
      if (approved !== target) {
        yield* authorize(target)
        approved = target
      }
      const started = Date.now()
      const response = yield* request(client, target, range, offset, validator).pipe(
        Effect.timeoutOrElse({ duration: 15_000, orElse: () => Effect.fail(new Interrupted("Download timed out")) }),
        Effect.retry({ times: 2, while: (cause) => cause instanceof Interrupted }),
        Effect.timeoutOrElse({ duration: remaining, orElse: () => Effect.fail(new Error("Download timed out")) }),
        Effect.mapError((error) => (error instanceof Interrupted ? new Error(error.message) : error)),
      )
      remaining -= Date.now() - started
      if (response.type === "redirect") {
        if (++redirects > 5) return yield* Effect.fail(new Error("Too many download redirects"))
        const next = URL.parse(response.location, target)
        if (!next || (parsed.protocol === "https:" && next.protocol !== "https:")) {
          return yield* Effect.fail(new Error("Invalid download redirect"))
        }
        target = next.href
        // Validators are scoped to a resource. Never splice across redirect targets.
        offset = 0
        chunks.length = 0
        total = undefined
        validator = undefined
        continue
      }
      if (response.type === "full") return { bytes: response.bytes, mime: response.mime }
      if (response.type === "fallback") {
        range = false
        continue
      }
      if (total !== undefined && response.total !== total)
        return yield* Effect.fail(new Error("File size changed during download"))
      total = response.total
      validator = response.etag
      chunks.push(response.bytes)
      offset += response.bytes.byteLength
      if (offset === total) return { bytes: Buffer.concat(chunks, total), mime: response.mime }
      // Without a strong validator we cannot safely combine multiple representations.
      if (!validator) range = false
    }
    return yield* Effect.fail(new Error("Too many partial responses to complete download"))
  })
}

function request(client: HttpClient.HttpClient, url: string, range: boolean, offset: number, validator?: string) {
  return Effect.gen(function* () {
    const end = offset + chunkSize - 1
    const req = HttpClientRequest.get(url).pipe(
      HttpClientRequest.setHeaders({
        "Accept-Encoding": "identity",
        ...(range ? { Range: "bytes=" + offset + "-" + end } : {}),
        ...(range && validator ? { "If-Range": validator } : {}),
      }),
    )
    const response = yield* verifiedGet(client, req, limit).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual", credentials: "omit" }),
      Effect.mapError(() => new Interrupted("Could not reach the download server")),
    )
    const headers = response.headers
    const status = response.status
    if ([301, 302, 303, 307, 308].includes(status) && headers.location) {
      return { type: "redirect", location: headers.location } as const
    }
    if (range && [400, 416].includes(status)) return { type: "fallback" } as const
    if ([408, 500, 502, 503, 504].includes(status))
      return yield* Effect.fail(new Interrupted("Download failed with HTTP " + status))
    if (status !== 200 && status !== 206) return yield* Effect.fail(new Error("Download failed with HTTP " + status))
    const mime = headers["content-type"]?.split(";")[0].trim().toLowerCase() || "application/octet-stream"
    const encoded = headers["content-encoding"] && headers["content-encoding"] !== "identity"
    const length = !encoded && headers["content-length"] ? Number(headers["content-length"]) : undefined
    if (length !== undefined && length > limit) return yield* Effect.fail(tooLarge())
    // An If-Range miss returns the whole new object. Discard previous chunks in that case.
    if (status === 200) {
      if (headers["content-range"] !== undefined)
        return yield* Effect.fail(new Error("Invalid byte range in download response"))
      return { type: "full", bytes: yield* body(response, length), mime } as const
    }
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(headers["content-range"] ?? "")
    const last = Number(match?.[2])
    const total = Number(match?.[3])
    if (!range || encoded || !match || Number(match[1]) !== offset || last < offset || last > end || last >= total) {
      return yield* Effect.fail(new Error("Invalid byte range in download response"))
    }
    if (total > limit) return yield* Effect.fail(tooLarge())
    const etag = /^"[^"]*"$/.test(headers.etag) ? headers.etag : undefined
    if (validator && validator !== etag) return yield* Effect.fail(new Error("File changed during download"))
    const bytes = yield* body(response, last - offset + 1)
    return { type: "partial", bytes, total, mime, etag } as const
  }).pipe(Effect.scoped)
}

function body(response: HttpClientResponse.HttpClientResponse, length?: number) {
  return Effect.gen(function* () {
    const chunks: Uint8Array[] = []
    let size = 0
    yield* Stream.runForEach(
      response.stream.pipe(Stream.mapError(() => new Interrupted("Download interrupted"))),
      (chunk) => {
        size += chunk.byteLength
        if (size > limit) return Effect.fail(tooLarge())
        if (length !== undefined && size > length)
          return Effect.fail(new Error("Download exceeded the advertised size"))
        chunks.push(chunk)
        return Effect.void
      },
    )
    if (!size || (length !== undefined && size !== length))
      return yield* Effect.fail(new Interrupted("Incomplete download"))
    return Buffer.concat(chunks, size)
  })
}

export function verifyDownload(filePath: string, bytes: Uint8Array, mime: string) {
  if (!bytes.byteLength) return Effect.fail(new Error("Empty download"))
  const header = new TextDecoder().decode(bytes.subarray(0, 1024))
  if (/\.pdf$/i.test(filePath) || mime === "application/pdf") {
    const tail = new TextDecoder().decode(bytes.subarray(-1024))
    if (!header.startsWith("%PDF-") || !/%%EOF\s*$/.test(tail)) {
      return Effect.fail(new Error("Invalid or incomplete PDF. Check the direct file URL."))
    }
  }
  if (!/\.html?$/i.test(filePath) && (mime === "text/html" || /^\s*<(?:!doctype html|html)\b/i.test(header))) {
    return Effect.fail(new Error("The server returned an HTML page. Check the direct file URL."))
  }
  return Effect.void
}
