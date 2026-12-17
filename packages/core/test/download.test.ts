import { describe, expect } from "bun:test"
import { Effect } from "effect"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/unstable/http"
import { download, verifyDownload } from "@trapgaint-ai/core/download"
import { it } from "./lib/effect"

const url = "https://example.com/file"
const next = "https://cdn.example.com/asset"
const partial = (body: string, range: string, etag?: string) =>
  new Response(body, { status: 206, headers: { "content-range": range, ...(etag ? { etag } : {}) } })

function transfer(responses: Response[], deny?: string) {
  const approvals: string[] = []
  const requests: HttpClientRequest.HttpClientRequest[] = []
  const client = HttpClient.make((req) =>
    Effect.sync(() => {
      const response = responses[requests.length]
      if (!response) throw new Error("Unexpected HTTP request")
      requests.push(req)
      return HttpClientResponse.fromWeb(req, response)
    }),
  )
  const run = download(url, (target) =>
    Effect.gen(function* () {
      approvals.push(target)
      if (target === deny) return yield* Effect.fail(new Error("Permission denied"))
    }),
  ).pipe(Effect.provideService(HttpClient.HttpClient, client))
  return { requests, approvals, run }
}

describe("download", () => {
  it.live("retries an incomplete interval from the last confirmed offset without duplicating bytes", () =>
    Effect.gen(function* () {
      const interrupted = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(Buffer.from("y"))
        },
        pull(controller) {
          controller.error(new Error("Connection closed"))
        },
      })
      const job = transfer([
        partial("abc", "bytes 0-2/6", '"v1"'),
        partial("x", "bytes 3-5/6", '"v1"'),
        new Response(interrupted, { status: 206, headers: { "content-range": "bytes 3-5/6", etag: '"v1"' } }),
        partial("def", "bytes 3-5/6", '"v1"'),
      ])
      expect((yield* job.run).bytes).toEqual(Buffer.from("abcdef"))
      expect(job.approvals).toEqual([url])
      expect(job.requests[0]?.headers["if-range"]).toBeUndefined()
      expect(job.requests[0]?.headers.range).toBe("bytes=0-524287")
      expect(job.requests.slice(1).map((req) => [req.headers.range, req.headers["if-range"]])).toEqual([
        ["bytes=3-524290", '"v1"'],
        ["bytes=3-524290", '"v1"'],
        ["bytes=3-524290", '"v1"'],
      ])
    }),
  )

  it.live("rejects missing, malformed, overlapping and inconsistent content ranges", () =>
    Effect.gen(function* () {
      for (const range of [
        "",
        "bytes 3-5/*",
        "bytes 2-4/6",
        "bytes 4-5/6",
        "bytes 3-2/6",
        "bytes 3-6/6",
        "bytes 3-524291/600000",
      ]) {
        const job = transfer([partial("abc", "bytes 0-2/6", '"v1"'), partial("def", range, '"v1"')])
        expect((yield* job.run.pipe(Effect.flip)).message).toContain("Invalid byte range")
      }
      const changed = transfer([partial("abc", "bytes 0-2/6", '"v1"'), partial("def", "bytes 3-5/7", '"v1"')])
      expect((yield* changed.run.pipe(Effect.flip)).message).toContain("File size changed")
      const excess = transfer([partial("abcd", "bytes 0-2/6", '"v1"')])
      expect((yield* excess.run.pipe(Effect.flip)).message).toContain("advertised size")
    }),
  )

  it.live("rejects changed, weak or missing validators after the first confirmed interval", () =>
    Effect.gen(function* () {
      for (const tag of ['"v2"', 'W/"v1"', undefined]) {
        const job = transfer([partial("abc", "bytes 0-2/6", '"v1"'), partial("def", "bytes 3-5/6", tag)])
        expect((yield* job.run.pipe(Effect.flip)).message).toContain("File changed")
      }
    }),
  )

  it.live("discards partial content when the conditional range request returns a full replacement", () =>
    Effect.gen(function* () {
      const job = transfer([
        partial("old", "bytes 0-2/6", '"v1"'),
        new Response("new file", { headers: { etag: '"v2"', "content-type": "text/plain; charset=utf-8" } }),
      ])
      expect(yield* job.run).toEqual({ bytes: Buffer.from("new file"), mime: "text/plain" })
      expect(job.requests[1]?.headers["if-range"]).toBe('"v1"')
    }),
  )

  it.live("rejects a response marked complete that only covers a partial range", () =>
    Effect.gen(function* () {
      const job = transfer([
        new Response("abc", { status: 200, headers: { "content-range": "bytes 0-2/9", "content-length": "3" } }),
      ])
      expect((yield* job.run.pipe(Effect.flip)).message).toMatch(/range|partial/i)
    }),
  )

  it.live("restarts without range headers when the first response has no strong validator or rejects ranges", () =>
    Effect.gen(function* () {
      for (const first of [
        partial("old", "bytes 0-2/6"),
        partial("old", "bytes 0-2/6", 'W/"v1"'),
        new Response(null, { status: 416 }),
      ]) {
        const job = transfer([first, new Response("complete")])
        expect((yield* job.run).bytes).toEqual(Buffer.from("complete"))
        expect(job.requests[1]?.headers.range).toBeUndefined()
        expect(job.requests[1]?.headers["if-range"]).toBeUndefined()
      }
    }),
  )

  it.live("asks for each redirect destination before accessing it and resets the previous file state", () =>
    Effect.gen(function* () {
      const denied = transfer([Response.redirect(next)], next)
      expect((yield* denied.run.pipe(Effect.flip)).message).toBe("Permission denied")
      expect(denied.approvals).toEqual([url, next])
      expect(denied.requests.map((request) => request.url)).toEqual([url])
      const allowed = transfer([
        partial("old", "bytes 0-2/6", '"v1"'),
        Response.redirect(next),
        partial("new", "bytes 0-2/3", '"v2"'),
      ])
      expect((yield* allowed.run).bytes).toEqual(Buffer.from("new"))
      expect(allowed.approvals).toEqual([url, next])
      expect(allowed.requests[2]?.headers.range).toBe("bytes=0-524287")
      expect(allowed.requests[2]?.headers["if-range"]).toBeUndefined()
      const downgrade = transfer([Response.redirect("http://example.com/open")])
      expect((yield* downgrade.run.pipe(Effect.flip)).message).toContain("Invalid download redirect")
      expect(downgrade.approvals).toEqual([url])
    }),
  )

  it.live("stops at the 32 MiB limit for declared, ranged and streamed sizes", () =>
    Effect.gen(function* () {
      const excess = 32 * 1024 * 1024 + 1
      const chunk = new Uint8Array(1024 * 1024)
      let remaining = 35
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (--remaining === 0) return controller.close()
          controller.enqueue(chunk)
        },
      })
      for (const response of [
        new Response("x", { headers: { "content-length": String(excess) } }),
        partial("x", "bytes 0-0/" + excess),
        new Response(stream),
      ]) {
        const job = transfer([response])
        expect((yield* job.run.pipe(Effect.flip)).message).toContain("32 MiB")
      }
      expect(remaining).toBeGreaterThan(0)
    }),
  )

  it.live("rejects empty bodies after bounded retries", () =>
    Effect.gen(function* () {
      const job = transfer([new Response(""), new Response(""), new Response("")])
      expect((yield* job.run.pipe(Effect.flip)).message).toContain("Incomplete download")
      expect(job.requests).toHaveLength(3)
    }),
  )
})

describe("verifyDownload", () => {
  it.live("rejects empty files even without a known format", () =>
    Effect.gen(function* () {
      expect((yield* verifyDownload("file.bin", new Uint8Array(), "application/octet-stream").pipe(Effect.flip)).message).toContain("Empty")
    }),
  )

  it.live("checks PDF signatures by both extension and MIME type", () =>
    Effect.gen(function* () {
      const valid = Buffer.from("%PDF-1.7\ncontent\n%%EOF\n")
      yield* verifyDownload("report.pdf", valid, "application/pdf")
      for (const bytes of [Buffer.from("other\n%%EOF"), Buffer.from("%PDF-1.7\npartial")]) {
        expect(
          (yield* verifyDownload("report.PDF", bytes, "application/octet-stream").pipe(Effect.flip)).message,
        ).toContain("PDF")
        expect((yield* verifyDownload("report.bin", bytes, "application/pdf").pipe(Effect.flip)).message).toContain(
          "PDF",
        )
      }
    }),
  )

  it.live("rejects HTML landing pages in other file types while preserving requested HTML", () =>
    Effect.gen(function* () {
      const html = Buffer.from("  <!doctype html><html><title>Landing page</title>")
      yield* verifyDownload("page.html", html, "text/html")
      expect((yield* verifyDownload("image.svg", html, "image/svg+xml").pipe(Effect.flip)).message).toContain("HTML")
      expect((yield* verifyDownload("file.zip", Buffer.from("page"), "text/html").pipe(Effect.flip)).message).toContain(
        "HTML",
      )
    }),
  )
})
