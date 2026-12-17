import { expect, test } from "bun:test"
import {
  createTrapgaintClient,
  resumeThread,
  startThread,
  type SessionDurableEvent,
  type SessionInputAdmitted,
} from "../src/v2/client"

const sessionID = "ses_demo"
const prompt = { text: "Check this file" }
const admission: SessionInputAdmitted = {
  sessionID,
  id: "msg_input",
  prompt,
  admittedSeq: 10,
  timeCreated: 100,
  delivery: "steer",
}
const model = { providerID: "test", id: "test-model" }
const tokens = { input: 15, output: 5, reasoning: 2, cache: { read: 7, write: 3 } }
const headers = { "content-type": "text/event-stream" }
const failure = { type: "unknown", message: "Model unavailable" } as const
const promoted = { messageID: admission.id, prompt, delivery: admission.delivery }
const first = { assistantMessageID: "msg_first" }
const last = { assistantMessageID: "msg_last" }

function event<T extends SessionDurableEvent["type"]>(
  seq: number,
  type: T,
  data: Omit<Extract<SessionDurableEvent, { type: T }>["data"], "sessionID" | "timestamp">,
) {
  return {
    id: "evt_" + seq,
    type,
    data: { ...data, sessionID, timestamp: 100 + seq },
    durable: { aggregateID: sessionID, seq, version: 1 },
  }
}

function frames(...events: ReturnType<typeof event>[]) {
  return events.map((item) => "data: " + JSON.stringify(item) + "\n\n").join("")
}

function transport(...responses: Response[]) {
  const requests: Request[] = []
  const client = createTrapgaintClient({
    baseUrl: "http://127.0.0.1:1",
    responseStyle: "data",
    fetch: async (input) => {
      const request = new Request(input)
      requests.push(request)
      const response = responses.shift()
      if (!response) return Response.json({ message: "Unexpected request " + request.url }, { status: 400 })
      return response
    },
  })
  return { client, requests }
}

test("queued prompts retain attachments and stream only the promoted turn after the admission cursor", async () => {
  const location = { directory: "/demo" }
  const options = { id: sessionID, location, agent: "build", model }
  const input = { ...prompt, files: [{ uri: "file:///demo/note.txt", name: "note.txt" }], agents: [{ name: "review" }] }
  const accepted = { ...input, files: [{ ...input.files[0], mime: "text/plain" }] }
  const target = event(15, "session.next.prompted", { ...promoted, prompt: accepted, delivery: "queue" })
  const answer = [
    event(16, "session.next.step.started", { ...last, agent: "build", model }),
    event(18, "session.next.text.ended", { ...last, textID: "txt_1", text: "Checked." }),
    event(19, "session.next.step.ended", { ...last, finish: "stop", tokens, cost: 0.25 }),
  ]
  const api = transport(
    Response.json({
      data: { ...options, projectID: "prj_demo", title: "Demo", time: { created: 100, updated: 100 }, tokens, cost: 0 },
    }),
    Response.json({ data: { ...admission, delivery: "queue", prompt: accepted } }),
    new Response(
      frames(
        event(11, "session.next.prompted", { ...promoted, messageID: "msg_previous" }),
        event(12, "session.next.step.started", { ...first, agent: "build", model }),
        event(13, "session.next.text.ended", { ...first, textID: "txt_previous", text: "Older answer." }),
        event(14, "session.next.step.ended", { ...first, finish: "stop", tokens, cost: 1 }),
        target,
        answer[0],
        event(17, "session.next.prompt.admitted", { ...promoted, messageID: "msg_next" }),
        answer[1],
        answer[2],
        event(20, "session.next.prompted", { ...promoted, messageID: "msg_next" }),
      ),
      { headers },
    ),
  )
  const thread = await startThread(api.client, { ...options, signal: new AbortController().signal })
  const turn = await thread.runStreamed(input, { id: admission.id, delivery: "queue" })
  expect(thread.id).toBe(sessionID)
  expect(turn.inputID).toBe(admission.id)
  expect(await Array.fromAsync(turn.events)).toEqual([target, ...answer])
  expect(api.requests.map((request) => request.method + " " + new URL(request.url).pathname)).toEqual([
    "POST /api/session",
    "POST /api/session/ses_demo/prompt",
    "GET /api/session/ses_demo/event",
  ])
  expect(await api.requests[0].json()).toEqual(options)
  expect(await api.requests[1].json()).toEqual({ id: admission.id, delivery: "queue", prompt: input })
  expect(new URL(api.requests[2].url).searchParams.get("after")).toBe("10")
})

test("run follows local tool failures through a correction, finishes after hosted tools, and adds step usage once", async () => {
  const local = { ...first, callID: "read", provider: { executed: false } }
  const hosted = { ...last, callID: "lookup", provider: { executed: true } }
  const progress = event(13, "session.next.text.ended", { ...first, textID: "txt_progress", text: "Checking." })
  const failed = event(15, "session.next.tool.failed", {
    ...local,
    error: { type: "unknown", message: "File missing" },
  })
  const success = event(19, "session.next.tool.success", {
    ...hosted,
    structured: {},
    content: [{ type: "text", text: "found" }],
  })
  const final = event(20, "session.next.text.ended", { ...last, textID: "txt_2", text: "File " })
  const suffix = event(21, "session.next.text.ended", { ...last, textID: "txt_3", text: "found." })
  const api = transport(
    Response.json({ data: admission }),
    new Response(
      frames(
        event(11, "session.next.prompted", promoted),
        event(12, "session.next.step.started", { ...first, agent: "build", model }),
        progress,
        event(14, "session.next.tool.called", { ...local, tool: "read", input: { filePath: "README" } }),
        failed,
        event(16, "session.next.step.ended", { ...first, tokens, cost: 0.25, finish: "stop" }),
        event(17, "session.next.step.started", { ...last, agent: "build", model }),
        event(18, "session.next.tool.called", { ...hosted, tool: "file_search", input: { query: "README" } }),
        success,
        final,
        final,
        suffix,
        event(22, "session.next.step.ended", {
          ...last,
          finish: "stop",
          tokens: { input: 20, output: 8, reasoning: 3, cache: { read: 1, write: 5 } },
          cost: 0.5,
        }),
        event(23, "session.next.step.failed", { ...last, error: failure }),
      ),
      { headers },
    ),
  )
  const thread = resumeThread(api.client, sessionID)
  expect(api.requests).toHaveLength(0)
  expect(await thread.run(prompt.text)).toEqual({
    sessionID,
    inputID: admission.id,
    finalResponse: "File found.",
    items: [progress, failed, success, final, suffix],
    usage: { input: 35, output: 13, reasoning: 5, cache: { read: 8, write: 8 } },
    cost: 0.75,
    finish: "stop",
  })
  expect(await api.requests[0].json()).toEqual({ prompt })
  expect(api.requests).toHaveLength(2)
})

test("an exact historical retry can start immediately after its original prompt", async () => {
  const api = transport(
    Response.json({ data: { ...admission, promotedSeq: admission.admittedSeq } }),
    new Response(
      frames(
        event(11, "session.next.step.started", { ...first, agent: "build", model }),
        event(12, "session.next.text.ended", { ...first, textID: "txt_first", text: "Original" }),
        event(13, "session.next.step.ended", { ...first, finish: "stop", tokens, cost: 0 }),
      ),
      { headers },
    ),
  )
  const result = await resumeThread(api.client, sessionID).run(prompt.text, { id: admission.id })
  expect(result.finalResponse).toBe("Original")
  expect(await api.requests[0].json()).toEqual({ id: admission.id, prompt })
})

test("canceling local observation releases the response without interrupting a shared session", async () => {
  const controller = new AbortController()
  let closed = false
  const api = transport(
    Response.json({ data: admission }),
    new Response(
      new ReadableStream({
        start(sink) {
          sink.enqueue(new TextEncoder().encode(frames(event(11, "session.next.prompted", promoted))))
        },
        cancel() {
          closed = true
        },
      }),
      { headers },
    ),
    new Response(null, { status: 204 }),
  )
  const thread = resumeThread(api.client, sessionID)
  const turn = await thread.runStreamed(prompt.text, { signal: controller.signal })
  expect((await turn.events.next()).done).toBe(false)
  const next = turn.events.next()
  controller.abort(new Error("stop waiting"))
  await expect(next).rejects.toThrow("stop waiting")
  expect(closed).toBe(true)
  expect(api.requests).toHaveLength(2)
  await thread.interrupt()
  expect(api.requests[2].method).toBe("POST")
  expect(new URL(api.requests[2].url).pathname).toBe("/api/session/ses_demo/interrupt")
}, 1500)

test("already aborted requests never create a session or submit work", async () => {
  const api = transport()
  const signal = AbortSignal.abort(new Error("canceled"))
  await expect(startThread(api.client, { signal })).rejects.toThrow("canceled")
  await expect(resumeThread(api.client, sessionID).run(prompt.text, { signal })).rejects.toThrow("canceled")
  expect(() => resumeThread(api.client, "")).toThrow("session ID")
  expect(api.requests).toHaveLength(0)
})

test("a rejected prompt preserves the conflict and never subscribes", async () => {
  const body = { _tag: "ConflictError", message: "Prompt ID already in use" }
  const api = transport(Response.json(body, { status: 409 }))
  const error = await resumeThread(api.client, sessionID)
    .run(prompt.text, { id: admission.id })
    .catch((reason: unknown) => reason)
  expect(error).toMatchObject({ message: body.message, cause: { status: 409, body } })
  expect(api.requests).toHaveLength(1)
})

test("step failures appear in the stream and become errors with their original cause in run", async () => {
  const failed = event(13, "session.next.step.failed", { ...first, error: failure })
  const response = () =>
    new Response(
      frames(
        event(11, "session.next.prompted", promoted),
        event(12, "session.next.step.started", { ...first, agent: "build", model }),
        failed,
      ),
      { headers },
    )
  const api = transport(Response.json({ data: admission }), response(), Response.json({ data: admission }), response())
  const thread = resumeThread(api.client, sessionID)
  const turn = await thread.runStreamed(prompt.text)
  expect((await Array.fromAsync(turn.events)).at(-1)).toEqual(failed)
  const error = await thread.run(prompt.text, { id: turn.inputID }).catch((reason: unknown) => reason)
  expect(error).toMatchObject({ message: failure.message, cause: failed })
})

test("silent sessions release their stream and retain the input ID for a retry", async () => {
  let closed = false
  const api = transport(
    Response.json({ data: admission }),
    new Response(
      new ReadableStream({
        cancel() {
          closed = true
        },
      }),
      { headers },
    ),
  )
  const thread = resumeThread(api.client, sessionID)
  await expect(thread.run(prompt.text, { idleTimeoutMs: -1 })).rejects.toThrow(RangeError)
  expect(api.requests).toHaveLength(0)
  const error = await thread.run(prompt.text, { idleTimeoutMs: 30 }).catch((reason: unknown) => reason)
  expect(error).toMatchObject({
    message: "Timed out waiting for session events",
    cause: { sessionID, inputID: admission.id },
  })
  expect(closed).toBe(true)
  expect(api.requests).toHaveLength(2)
})

test("threads use the client's project unless an explicit location overrides it", async () => {
  const bodies: unknown[] = []
  const client = createTrapgaintClient({
    directory: "/tmp/directory with spaces",
    experimental_workspaceID: "ws_test",
    fetch: async (input) => {
      bodies.push(await new Request(input).json())
      return Response.json({ data: { id: sessionID } })
    },
  })
  await startThread(client)
  await startThread(client, { location: { directory: "/other" } })
  expect(bodies).toEqual([
    { location: { directory: "/tmp/directory with spaces", workspaceID: "ws_test" } },
    { location: { directory: "/other" } },
  ])
})

test("an incomplete response never reports a partial answer as successful", async () => {
  const api = transport(
    Response.json({ data: admission }),
    new Response(
      frames(
        event(11, "session.next.prompted", promoted),
        event(12, "session.next.step.started", { ...first, agent: "build", model }),
        event(13, "session.next.text.ended", { ...first, textID: "txt_partial", text: "Checking" }),
      ),
      { headers },
    ),
  )
  const error = await resumeThread(api.client, sessionID)
    .run(prompt.text)
    .catch((reason: unknown) => reason)
  expect(error).toMatchObject({
    message: expect.stringContaining("closed before"),
    cause: { sessionID, inputID: admission.id },
  })
})
