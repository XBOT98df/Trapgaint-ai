import { execFile, type ExecFileOptionsWithBufferEncoding } from "node:child_process"
import { Effect, Option } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/unstable/http"

const issuer = "UNABLE_TO_GET_ISSUER_CERT_LOCALLY"
const allowed = new Set(["accept", "accept-language", "user-agent", "accept-encoding", "range", "if-range"])
const headerLimit = 128 * 1024
const maxBody = 32 * 1024 * 1024
const windowsRoot = "C:\\Windows"

// Only for anonymous download and webfetch GETs. A system client can build
// issuer chains missing from the runtime's certificate store.
export const verifiedGet = makeVerifiedGet(process.platform, curl, process.env.SystemRoot, async (url, headers, limit, signal) => {
  const { issuerGet } = await import("./issuer-get")
  return issuerGet(url, headers, limit, signal)
})

/** @internal Exposes the process boundary for local tests without changing global TLS settings. */
export function makeVerifiedGet(platform: NodeJS.Platform, run: typeof curl, root?: string, complete?: typeof import("./issuer-get").issuerGet) {
  const system = systemCurl(platform, root)
  return (client: HttpClient.HttpClient, req: HttpClientRequest.HttpClientRequest, limit: number) =>
    HttpClient.withScope(client)
      .execute(req)
      .pipe(
        Effect.catch((error) =>
          Effect.gen(function* () {
            if (error.reason._tag !== "TransportError" || !missingIssuer(error.reason.cause)) {
              return yield* Effect.fail(error)
            }
            const options = Option.getOrUndefined(yield* Effect.serviceOption(FetchHttpClient.RequestInit))
            if (options?.headers || (options?.credentials && options.credentials !== "omit"))
              return yield* Effect.fail(error)
            const request = publicRequest(req, error.request)
            if (!request || !Number.isSafeInteger(limit) || limit < 1 || limit > maxBody)
              return yield* Effect.fail(error)
            if (complete && (platform === "android" || (platform === "win32" && system))) {
              const recovered = yield* Effect.tryPromise({
                try: (signal) => complete(request.url, req.headers, limit, signal),
                catch: () => error,
              }).pipe(Effect.option)
              if (Option.isSome(recovered)) return HttpClientResponse.fromWeb(req, recovered.value)
            }
            if (!system) return yield* Effect.fail(error)
            return yield* Effect.tryPromise({
              try: async (signal) => {
                const result = await run({
                  executable: system.executable,
                  args: argumentsForCurl(limit),
                  config: request.config,
                  options: {
                    signal,
                    cwd: system.cwd,
                    env: system.env,
                    shell: false,
                    windowsHide: true,
                    encoding: "buffer",
                    timeout: 16_000,
                    killSignal: "SIGKILL",
                    // Older curl versions only enforce --max-filesize on known sizes.
                    maxBuffer: limit + headerLimit + 32,
                  },
                })
                return HttpClientResponse.fromWeb(req, responseFromCurl(result, limit))
              },
              catch: () => error,
            })
          }),
        ),
      )
}

function systemCurl(platform: NodeJS.Platform, root?: string) {
  if (platform === "darwin") return { executable: "/usr/bin/curl", cwd: "/usr/bin", env: {} }
  // Never resolve an executable from PATH, the project, or an arbitrary environment path.
  if (platform !== "win32" || root?.toLowerCase() !== windowsRoot.toLowerCase()) return
  const cwd = windowsRoot + "\\System32"
  return { executable: cwd + "\\curl.exe", cwd, env: { SystemRoot: windowsRoot } }
}

function missingIssuer(cause: unknown) {
  // Bun exposes the error code directly. Node fetch wraps it in a TypeError.
  if (!cause || typeof cause !== "object") return false
  if ("code" in cause) return cause.code === issuer
  return "cause" in cause && cause.cause instanceof Error && "code" in cause.cause && cause.cause.code === issuer
}

function publicRequest(req: HttpClientRequest.HttpClientRequest, sent: HttpClientRequest.HttpClientRequest) {
  if (req.method !== "GET" || sent.method !== "GET" || req.body._tag !== "Empty" || sent.body._tag !== "Empty") return
  const url = Option.getOrUndefined(HttpClientRequest.toUrl(req))
  if (!url || url.protocol !== "https:" || url.username || url.password) return
  if (Option.getOrUndefined(HttpClientRequest.toUrl(sent))?.href !== url.href) return
  // Effect injects trace headers on send. Don't forward them or accept client-added credentials.
  if (Object.keys(sent.headers).some((name) => !allowed.has(name) && name !== "b3" && name !== "traceparent")) return
  url.hash = ""
  if (url.href.length > 16 * 1024) return
  const lines = ["url = " + JSON.stringify(url.href)]
  for (const [name, value] of Object.entries(req.headers)) {
    if (!allowed.has(name) || value.length > 8192 || /[^ -~]/.test(value)) return
    if (name === "accept-encoding" && value !== "identity") return
    lines.push("header = " + JSON.stringify(name + ": " + value))
  }
  return { url, config: lines.join("\n") + "\n" }
}

function argumentsForCurl(limit: number) {
  // No curlrc, URL expansion, automatic redirects, cookies or credentials. Keep URLs
  // and request headers on stdin so signed query strings cannot appear in argv.
  return [
    "-q",
    "--silent",
    "--globoff",
    "--proto",
    "=https",
    "--max-time",
    "15",
    "--max-filesize",
    String(limit),
    "--include",
    "--write-out",
    "|%{size_download}",
    "--config",
    "-",
  ]
}

// --include works on older system curl releases without %{header_json}. Parse only
// the header prefix and check the reported transfer size before returning binary data.
function responseFromCurl(result: Buffer, limit: number) {
  const split = result.lastIndexOf("|")
  if (split < 0 || result.length - split > 32) throw new Error("Missing transfer size")
  const size = result.toString("latin1", split + 1)
  if (!/^\d+(?:\.0+)?$/.test(size) || Number(size) > limit) throw new Error("Invalid transfer size")
  const prefix = result.subarray(0, Math.min(split, headerLimit))
  let start = 0
  while (start < prefix.length) {
    const end = prefix.indexOf("\r\n\r\n", start)
    if (end < 0) break
    const lines = prefix.toString("latin1", start, end).split("\r\n")
    const status = Number(/^HTTP\/(?:1\.[01]|2|3) ([1-5]\d\d)(?: |$)/.exec(lines[0] ?? "")?.[1])
    if (!status || status === 101) throw new Error("Invalid response status")
    start = end + 4
    if (status < 200) continue
    if (split - start !== Number(size)) throw new Error("Inconsistent transfer size")
    const headers = new Headers()
    for (const line of lines.slice(1)) {
      const colon = line.indexOf(":")
      if (colon <= 0) throw new Error("Invalid response header")
      headers.append(line.slice(0, colon), line.slice(colon + 1).trim())
    }
    const body = [204, 205, 304].includes(status) ? null : new Uint8Array(result.subarray(start, split))
    return new Response(body, { status, headers })
  }
  throw new Error("Incomplete response headers")
}

function curl(input: {
  executable: string
  args: string[]
  options: ExecFileOptionsWithBufferEncoding
  config: string
}) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = execFile(input.executable, input.args, input.options, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    )
    child.stdin
      ?.on("error", (error) => {
        child.kill("SIGKILL")
        reject(error)
      })
      .end(input.config)
  })
}
