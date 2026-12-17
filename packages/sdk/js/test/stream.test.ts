import { expect, test } from "bun:test"
import { createTrapgaintClient } from "../src/v2/client"
import type { SessionDurableEvent } from "../src/v2/client"

const baseUrl = "http://127.0.0.1:1"
const headers = { "content-type": "text/event-stream; charset=utf-8" }
const encoder = new TextEncoder()

function events(...chunks: string[]) {
  return new Response(
    new ReadableStream({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)))
        controller.close()
      },
    }),
    { headers },
  )
}

test("a CRLF split across packets does not split a multiline event or swallow the next event", async () => {
  const client = createTrapgaintClient({
    baseUrl,
    fetch: async () =>
      events(
        ": keepalive\r",
        '\nid: 17\r\ndata: {"type":\r',
        '\ndata: "connected"}\r\n\r',
        '\ndata: {"type":"next"}\n\n',
      ),
  })
  const received: unknown[] = []
  const result = await client.event.subscribe(
    {},
    { sseMaxRetryAttempts: 1, onSseEvent: (event) => received.push(event) },
  )
  expect(await Array.fromAsync(result.stream)).toEqual([{ type: "connected" }, { type: "next" }])
  expect(received).toHaveLength(2)
  expect(received[0]).toMatchObject({ id: "17", data: { type: "connected" } })
})

test("returning an iterator cancels the response body", async () => {
  let cancelled = false
  const client = createTrapgaintClient({
    baseUrl,
    fetch: async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"type":"ready"}\n\n'))
          },
          cancel() {
            cancelled = true
          },
        }),
        { headers },
      ),
  })
  const result = await client.event.subscribe()
  for await (const event of result.stream) {
    expect(event).toEqual({ type: "ready" })
    break
  }
  expect(cancelled).toBe(true)
})

test("aborting in retry backoff closes the stream immediately without another fetch", async () => {
  const controller = new AbortController()
  let calls = 0
  const client = createTrapgaintClient({
    baseUrl,
    fetch: async () => {
      calls++
      throw new Error("connection lost")
    },
  })
  const result = await client.event.subscribe(
    {},
    {
      signal: controller.signal,
      sseDefaultRetryDelay: 10_000,
      onSseError: () => queueMicrotask(() => controller.abort()),
    },
  )
  expect(await result.stream.next()).toMatchObject({ done: true })
  expect(calls).toBe(1)
}, 1500)

test("an authentication error reports its status once and closes the stream", async () => {
  const errors: unknown[] = []
  const client = createTrapgaintClient({
    baseUrl,
    fetch: async () => Response.json({ message: "Login required" }, { status: 401 }),
  })
  const result = await client.event.subscribe(
    {},
    { sseMaxRetryAttempts: 3, sseDefaultRetryDelay: 0, onSseError: (error) => errors.push(error) },
  )
  expect(await Array.fromAsync(result.stream)).toEqual([])
  expect(errors).toHaveLength(1)
  expect(errors[0]).toMatchObject({ cause: { status: 401 } })
})

test("durable events reconnect after the last delivered sequence and retain request options", async () => {
  const requests: Request[] = []
  const client = createTrapgaintClient({
    baseUrl,
    directory: "/workspace/demo",
    fetch: async (input) => {
      requests.push(new Request(input))
      if (requests.length > 1) return events('data: {"durable":{"aggregateID":"ses_test","seq":13}}\n\n')
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode('id: message-12\ndata: {"durable":{"aggregateID":"ses_test","seq":12}}\n\n'),
            )
          },
          pull(controller) {
            if (controller.desiredSize === 1) controller.error(new Error("disconnected"))
          },
        }),
        { headers },
      )
    },
  })
  const result = await client.v2.session.events(
    { sessionID: "ses_test", after: 10 },
    { sseMaxRetryAttempts: 2, sseDefaultRetryDelay: 0 },
  )
  const rows: SessionDurableEvent[] = await Array.fromAsync(result.stream)
  expect(rows.map((row) => row.durable?.seq)).toEqual([12, 13])
  expect(requests.map((req) => new URL(req.url).searchParams.get("after"))).toEqual(["10", "12"])
  expect(requests[1].headers.get("last-event-id")).toBe("message-12")
  expect(new URL(requests[1].url).searchParams.get("location[directory]")).toBe("/workspace/demo")
})

test("v1 event subscriptions use the caller's transport and directory like ordinary requests", async () => {
  const legacy = await import("../src/client")
  const requests: Request[] = []
  const client = legacy.createTrapgaintClient({
    baseUrl,
    directory: "/project",
    fetch: async (req) => {
      requests.push(req)
      return events('data: {"type":"ready"}\n\n')
    },
  })
  const result = await client.event.subscribe({ sseMaxRetryAttempts: 1 })
  expect(await Array.fromAsync(result.stream)).toEqual([{ type: "ready" }])
  expect(new URL(requests[0].url).searchParams.get("directory")).toBe("/project")
})

test("replayed durable events are skipped before transforms and callbacks, even on reconnect", async () => {
  const seen: unknown[] = []
  const transformed: unknown[] = []
  const requests: string[] = []
  const frame = (seq: number) => "data: " + JSON.stringify({ durable: { aggregateID: "ses_test", seq } }) + "\n\n"
  const client = createTrapgaintClient({
    baseUrl,
    fetch: async (input) => {
      requests.push(new Request(input).url)
      if (requests.length > 1) return events(frame(10), frame(11), frame(12), frame(12))
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode(frame(10) + frame(11)))
          },
          pull(controller) {
            if (controller.desiredSize === 1) controller.error(new Error("closed"))
          },
        }),
        { headers },
      )
    },
  })
  const result = await client.v2.session.events(
    { sessionID: "ses_test", after: 10 },
    {
      throwOnError: true,
      sseDefaultRetryDelay: 0,
      sseMaxRetryAttempts: 2,
      responseTransformer: async (data) => {
        transformed.push(data)
        return "row"
      },
      onSseEvent: (event) => seen.push(event.data),
    },
  )
  expect(await Array.fromAsync(result.stream)).toEqual(["row", "row"])
  expect(seen).toEqual(["row", "row"])
  expect(transformed).toHaveLength(2)
  expect(new URL(requests[1]).searchParams.get("after")).toBe("11")
})

test("malformed durable JSON fails once instead of corrupting the typed event stream", async () => {
  let calls = 0
  const client = createTrapgaintClient({
    baseUrl,
    fetch: async () => {
      calls++
      return events("data: {broken\n\n")
    },
  })
  const result = await client.v2.session.events(
    { sessionID: "ses_test" },
    { throwOnError: true, sseMaxRetryAttempts: 2, sseDefaultRetryDelay: 0 },
  )
  await expect(result.stream.next()).rejects.toThrow("Invalid session event")
  expect(calls).toBe(1)
})

test("plain SSE data and non-session event ids remain independent of the session cursor", async () => {
  const client = createTrapgaintClient({
    baseUrl,
    fetch: async () => events("id: 1\ndata: hello\n\nid: 1\ndata: world\n\n"),
  })
  expect(await Array.fromAsync((await client.event.subscribe()).stream)).toEqual(["hello", "world"])
})
