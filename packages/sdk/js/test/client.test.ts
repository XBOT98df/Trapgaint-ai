import { expect, test } from "bun:test"
import { createTrapgaintClient } from "../src/client"
import { data } from "../src/v2/index"

const v2 = await import("../src/v2/client")
const baseUrl = "http://test"

test("message.user creates unique ordered message and part IDs with intact parent links", () => {
  const input = {
    sessionID: "ses_test",
    agent: "build",
    model: { providerID: "test", modelID: "test" },
    parts: [
      { type: "text", text: "first" },
      { type: "text", text: "second" },
    ],
  } as const
  const rows = Array.from({ length: 100 }, () => data.message.user({ ...input, parts: [...input.parts] }))
  const ids = rows.map((row) => row.info.id)
  const parts = rows.flatMap((row) => row.parts.map((p) => p.id))
  expect(new Set(ids).size).toBe(rows.length)
  expect(new Set(parts).size).toBe(2 * rows.length)
  expect(ids.every((id) => /^msg_[a-zA-Z0-9]{26}$/.test(id))).toBe(true)
  expect(parts.every((id) => /^prt_[a-zA-Z0-9]{26}$/.test(id))).toBe(true)
  expect(ids).toEqual([...ids].sort())
  expect(parts).toEqual([...parts].sort())
  expect(
    rows.every((row) =>
      row.parts.every((part) => part.messageID === row.info.id && part.sessionID === input.sessionID),
    ),
  ).toBe(true)
  expect(rows[0].parts[1]).toMatchObject({ type: "text", text: "second" })
})

for (const [version, create] of [
  ["v1", createTrapgaintClient],
  ["v2", v2.createTrapgaintClient],
] as const) {
  test(version + " keeps Headers and a frozen caller config intact when adding a location", async () => {
    const headers = new Headers({ "x-test": "preserved" })
    const requests: Request[] = []
    const config = Object.freeze({
      baseUrl,
      directory: "/tmp/space % /हैलो",
      headers,
      fetch: async (request: Request) => {
        requests.push(request)
        return Response.json([])
      },
    })
    await create(config).session.list()
    expect(requests[0].headers.get("x-test")).toBe("preserved")
    expect(requests[0].headers.has("x-trapgaint-directory")).toBe(false)
    expect(new URL(requests[0].url).searchParams.get("directory")).toBe(config.directory)
    expect(headers.has("x-trapgaint-directory")).toBe(false)
  })

  test(version + " reports nested provider errors and keeps the original status and payload", async () => {
    const body = { error: { message: "The selected model is unavailable", code: "model_not_found" } }
    const client = create({ baseUrl, fetch: async () => Response.json(body, { status: 404 }), throwOnError: true })
    const error = await client.session.list().catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({ message: body.error.message, cause: { status: 404, body } })
  })

  test(version + " detects HTML app fallbacks with charset instead of returning a successful payload", async () => {
    const client = create({
      baseUrl,
      fetch: async () => new Response("<html></html>", { headers: { "content-type": "text/html; charset=utf-8" } }),
    })
    await expect(client.session.list()).rejects.toThrow("not supported by this version")
  })
}

for (const [version, create] of [
  ["v1", createTrapgaintClient],
  ["v2", v2.createTrapgaintClient],
] as const) {
  test(version + " resolves the local server by default outside a browser", async () => {
    const requests: Request[] = []
    const sdk = create({
      fetch: async (request: Request) => {
        requests.push(request)
        return Response.json([])
      },
    })
    await sdk.session.list()
    expect(requests[0].url).toBe("http://localhost:4096/session")
  })
  test(version + " preserves HTTP errors from an HTML proxy in tuple mode", async () => {
    const client = create({
      baseUrl,
      fetch: async () => new Response("Access denied", { status: 403, headers: { "content-type": "text/html" } }),
    })
    const result = await client.session.list()
    expect(result.response.status).toBe(403)
    expect(result.error).toBe("Access denied")
  })
}

test("an explicit V2 location overrides the client defaults in both query spellings", async () => {
  const requests: Request[] = []
  const sdk = v2.createTrapgaintClient({
    baseUrl,
    directory: "/default",
    experimental_workspaceID: "old",
    fetch: async (input) => {
      requests.push(new Request(input))
      return Response.json([])
    },
  })
  await sdk.v2.fs.list({ location: { directory: "/explicit", workspace: "ws2" } })
  const query = new URL(requests[0].url).searchParams
  expect(query.get("directory")).toBe("/explicit")
  expect(query.get("location[directory]")).toBe("/explicit")
  expect(query.get("workspace")).toBe("ws2")
  expect(query.get("location[workspace]")).toBe("ws2")
})
