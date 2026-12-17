import type { ServerSentEventsOptions, ServerSentEventsResult } from "./v2/gen/core/serverSentEvents.gen.js"

type Options<T> = Omit<ServerSentEventsOptions<T>, "fetch"> & {
  fetch?: (request: Request) => Promise<Response>
  throwOnError?: boolean
}

export function createSseClient<TData, TReturn = void>(
  options: Options<TData>,
): ServerSentEventsResult<TData, TReturn> {
  return { stream: subscribe(options) as ServerSentEventsResult<TData, TReturn>["stream"] }
}

async function* subscribe<T>(options: Options<T>) {
  const url = new URL(options.url, typeof location === "undefined" ? undefined : location.href)
  const session = url.pathname.match(/\/api\/session\/([^/]+)\/event$/)?.[1]
  const signal = options.signal ?? new AbortController().signal
  const send = options.fetch ?? fetch
  const headers = new Headers(options.headers)
  if (!headers.has("accept")) headers.set("accept", "text/event-stream")
  let delay = options.sseDefaultRetryDelay ?? 3000
  let id: string | undefined
  let attempts = 0

  while (!signal.aborted) {
    attempts++
    let retryable = true
    const connection = new AbortController()
    try {
      const init = {
        ...options,
        body: options.serializedBody,
        headers,
        signal: AbortSignal.any([signal, connection.signal]),
      }
      const request = options.onRequest ? await options.onRequest(url.href, init) : new Request(url, init)
      if (signal.aborted) return
      const response = await send(request)
      if (response.status === 204 || signal.aborted) {
        await response.body?.cancel().catch(() => {})
        return
      }
      if (!response.ok) {
        retryable = [408, 425, 429].includes(response.status) || response.status >= 500
        await response.body?.cancel().catch(() => {})
        throw new Error("SSE failed: " + response.status + " " + response.statusText, {
          cause: { status: response.status },
        })
      }
      const type = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase()
      if (type && type !== "text/event-stream") {
        retryable = false
        await response.body?.cancel().catch(() => {})
        throw new Error("Expected text/event-stream, received " + type)
      }
      if (!response.body) throw new Error("No body in SSE response")

      for await (const block of frames(response.body, signal)) {
        const lines: string[] = []
        let event: string | undefined
        for (const line of block.split("\n")) {
          const colon = line.indexOf(":")
          const key = colon < 0 ? line : line.slice(0, colon)
          const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "")
          if (key === "data") lines.push(value)
          if (key === "event") event = value
          if (key === "id" && !value.includes("\0")) id = value
          if (key === "retry" && /^\d+$/.test(value)) delay = Number(value)
        }
        if (id !== undefined) {
          if (id === "") headers.delete("last-event-id")
          else headers.set("last-event-id", id)
        }
        if (!lines.length) continue
        // A callback/validator exception is a consumer error. Never reconnect and
        // deliver the same side effect again because a listener threw.
        retryable = false
        const raw = lines.join("\n")
        let data: unknown
        try {
          data = JSON.parse(raw)
        } catch {
          if (session) throw new Error("Invalid session event JSON")
          data = raw
        }
        // Use the wire event before a transformer changes its shape. The session
        // endpoint's cursor is exclusive, including on an overlapping reconnect.
        if (session && data && typeof data === "object" && "durable" in data) {
          const durable = data.durable
          if (
            durable &&
            typeof durable === "object" &&
            "aggregateID" in durable &&
            durable.aggregateID === session &&
            "seq" in durable &&
            typeof durable.seq === "number" &&
            Number.isSafeInteger(durable.seq)
          ) {
            if (durable.seq <= Number(url.searchParams.get("after") ?? -1)) {
              retryable = true
              continue
            }
            url.searchParams.set("after", String(durable.seq))
          }
        }
        if (data !== raw) {
          await options.responseValidator?.(data)
          if (options.responseTransformer) data = await options.responseTransformer(data)
        }
        if (signal.aborted) return
        options.onSseEvent?.({ data: data as T, event, id, retry: delay })
        yield data
        retryable = true
      }
      return
    } catch (error) {
      if (signal.aborted) return
      options.onSseError?.(error)
      if (!retryable || attempts >= (options.sseMaxRetryAttempts ?? Infinity)) {
        if (options.throwOnError) throw error
        return
      }
      const backoff = Math.min(delay * 2 ** (attempts - 1), options.sseMaxRetryDelay ?? 30_000)
      await pause(backoff, signal, options.sseSleepFn)
    } finally {
      connection.abort()
    }
  }
}

async function* frames(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  const cancel = () => reader.cancel().catch(() => {})
  signal.addEventListener("abort", cancel, { once: true })
  let buffer = ""
  let carriage = false
  try {
    while (!signal.aborted) {
      const next = await reader.read()
      if (next.done || signal.aborted) return
      const text = decoder.decode(next.value, { stream: true })
      if (!text) continue
      // CR is already a line break. If the LF arrives in the following packet,
      // consume it without manufacturing an empty line between data fields.
      const chunk = carriage && text.startsWith("\n") ? text.slice(1) : text
      carriage = text.endsWith("\r")
      buffer += chunk.replace(/\r\n?/g, "\n")
      let end = buffer.indexOf("\n\n")
      while (!signal.aborted && end >= 0) {
        const block = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        if (block) yield block
        end = buffer.indexOf("\n\n")
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel)
    // The response can wait for the fetch to be aborted before acknowledging
    // cancellation. Let the enclosing iterator release that connection first.
    void cancel()
    reader.releaseLock()
  }
}

function pause(ms: number, signal: AbortSignal, sleep?: (ms: number) => Promise<void>) {
  if (signal.aborted) return
  return new Promise<void>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener("abort", finish)
      resolve()
    }
    const timer = sleep ? undefined : setTimeout(finish, ms)
    signal.addEventListener("abort", finish, { once: true })
    if (sleep)
      sleep(ms).then(finish, (error) => {
        signal.removeEventListener("abort", finish)
        reject(error)
      })
  })
}
