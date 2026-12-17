import { expect } from "bun:test"
import path from "node:path"
import { Effect } from "effect"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { SessionProjector } from "@trapgaint-ai/core/session/projector"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Session } from "@/session/session"
import { SessionPrompt } from "@/session/prompt"
import { bootstrapReplacement, provideTmpdirServer } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { reply, TestLLMServer } from "../lib/llm-server"
import { testProviderConfig } from "../lib/test-provider"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      SessionPrompt.node,
      Session.node,
      SessionProjector.node,
      FSUtil.node,
      CrossSpawnSpawner.node,
      LayerNode.make({ service: TestLLMServer, layer: TestLLMServer.layer, deps: [] }),
    ]),
    [
      bootstrapReplacement,
      [RuntimeFlags.node, RuntimeFlags.layer({ experimentalEventSystem: true, client: "desktop" })],
    ],
  ),
)

function config(url: string) {
  return {
    model: "test/test-model",
    lsp: false as const,
    formatter: false as const,
    provider: { test: { ...testProviderConfig(url).provider.test, npm: "@ai-sdk/openai" } },
  }
}

function output(hit: { body: Record<string, unknown> }) {
  const input = hit.body.input as { type: string; output?: string }[]
  return input.findLast((item) => item.type === "function_call_output")?.output ?? ""
}

it.live("desktop can discover tools, correct a missing write argument and verify the file", () =>
  provideTmpdirServer(
    Effect.fnUntraced(function* ({ dir, llm }) {
      const fs = yield* FSUtil.Service
      const sessions = yield* Session.Service
      const prompt = yield* SessionPrompt.Service
      const session = yield* sessions.create({
        title: "Verify notes",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      const filePath = path.join(dir, "notes.txt")
      const rejected = path.join(dir, "rejected.txt")
      yield* llm.tool("tool_search", { query: "select:write, read" })
      yield* llm.toolMatch(
        (hit) => output(hit).includes('"name":"read"') && output(hit).includes('"name":"write"'),
        "write",
        { filePath: rejected },
      )
      yield* llm.toolMatch((hit) => output(hit).includes('Missing required field ["content"]'), "write", {
        content: "Meeting notes",
        filePath,
      })
      yield* llm.toolMatch((hit) => output(hit).includes("Wrote file successfully"), "READ", { filePath })
      yield* llm.textMatch((hit) => output(hit).includes("Meeting notes"), "Verified notes.txt.")
      const result = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "Write Meeting notes to notes.txt and read it back." }],
      })
      expect(yield* llm.calls).toBe(5)
      expect(yield* fs.existsSafe(rejected)).toBe(false)
      expect(yield* fs.readFileStringSafe(filePath)).toBe("Meeting notes")
      expect(result.parts).toContainEqual(expect.objectContaining({ type: "text", text: "Verified notes.txt." }))
    }),
    { config },
  ),
)

it.live("desktop discovers download, preserves an existing PDF and resumes an interrupted transfer", () =>
  provideTmpdirServer(
    Effect.fnUntraced(function* ({ dir, llm }) {
      const fs = yield* FSUtil.Service
      const sessions = yield* Session.Service
      const prompt = yield* SessionPrompt.Service
      const session = yield* sessions.create({ title: "Download a chapter" })
      const original = path.join("study notes", "chapter.pdf")
      const filePath = path.join("study notes", "chapter (2).pdf")
      yield* fs.writeWithDirs(path.join(dir, original), "keep the original")
      const header = Buffer.from("%PDF-1.7\n")
      const tail = Buffer.concat([Buffer.from([0, 128, 255]), Buffer.from("\n%%EOF\n")])
      const pdf = Buffer.concat([header, tail])
      const requests: { range: string | null; validator: string | null }[] = []
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch(request) {
              requests.push({ range: request.headers.get("range"), validator: request.headers.get("if-range") })
              const first = requests.length === 1
              const from = first ? 0 : header.length
              const to = (first ? header.length : pdf.length) - 1
              // The second response ends before its advertised interval is complete.
              const bytes = first ? header : requests.length === 2 ? tail.subarray(0, 1) : tail
              return new Response(bytes, {
                status: 206,
                headers: {
                  "content-range": "bytes " + from + "-" + to + "/" + pdf.length,
                  "content-type": "application/pdf",
                  etag: '"chapter"',
                },
              })
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const url = new URL("/chapter.pdf", server.url).href
      yield* llm.tool("tool_search", { query: "download a PDF file", limit: 1 })
      yield* llm.toolMatch((hit) => output(hit).includes('"name":"download"'), "download", { url, filePath: original })
      yield* llm.toolMatch((hit) => output(hit).includes("Destination already exists"), "download", { url, filePath })
      yield* llm.textMatch(
        (hit) =>
          output(hit).includes("chapter (2).pdf") && output(hit).includes(pdf.length + " bytes, application/pdf"),
        "Saved the new copy.",
      )
      const result = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "Download " + url + " to " + original + ". If it exists, use " + filePath }],
      })

      expect(result.parts).toContainEqual(expect.objectContaining({ type: "text", text: "Saved the new copy." }))
      expect(yield* llm.calls).toBe(4)
      expect(requests).toEqual([
        { range: expect.stringMatching(/^bytes=0-\d+$/), validator: null },
        { range: expect.stringContaining("bytes=" + header.length + "-"), validator: '"chapter"' },
        { range: requests[1]?.range, validator: '"chapter"' },
      ])
      expect(yield* fs.readFileString(path.join(dir, original))).toBe("keep the original")
      expect(Buffer.from(yield* fs.readFile(path.join(dir, filePath)))).toEqual(pdf)
      expect((yield* fs.readDirectory(path.join(dir, "study notes"))).sort()).toEqual([
        "chapter (2).pdf",
        "chapter.pdf",
      ])
    }),
    { config },
  ),
)

it.live("desktop denies a download redirect before requesting the blocked URL or creating a file", () =>
  provideTmpdirServer(
    Effect.fnUntraced(function* ({ dir, llm }) {
      const fs = yield* FSUtil.Service
      const sessions = yield* Session.Service
      const prompt = yield* SessionPrompt.Service
      const requests: string[] = []
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          Bun.serve({
            hostname: "127.0.0.1",
            port: 0,
            fetch(request) {
              const url = new URL(request.url)
              requests.push(url.pathname)
              if (url.pathname === "/start") return Response.redirect(new URL("/blocked", url).href, 302)
              return new Response("unexpected")
            },
          }),
        ),
        (server) => Effect.promise(() => server.stop(true)),
      )
      const session = yield* sessions.create({
        title: "Check download redirect",
        permission: [{ permission: "webfetch", pattern: new URL("/blocked", server.url).href, action: "deny" }],
      })
      const url = new URL("/start", server.url).href
      yield* llm.tool("download", { url, filePath: "notes.txt" })
      yield* llm.text("The redirect was blocked.")
      yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "Save " + url + " to notes.txt." }],
      })
      expect(requests).toEqual(["/start"])
      expect(yield* fs.existsSafe(path.join(dir, "notes.txt"))).toBe(false)
      const history = yield* sessions.messages({ sessionID: session.id })
      expect(history.flatMap((message) => message.parts).find((part) => part.type === "tool")?.state).toMatchObject({
        status: "error",
        error: expect.stringContaining("rule"),
      })
    }),
    { config },
  ),
)

it.live("desktop hides download from model tools and discovery when web access is denied", () =>
  provideTmpdirServer(
    Effect.fnUntraced(function* ({ llm }) {
      const sessions = yield* Session.Service
      const prompt = yield* SessionPrompt.Service
      const session = yield* sessions.create({
        title: "Check download availability",
        permission: [{ permission: "webfetch", pattern: "*", action: "deny" }],
      })
      yield* llm.tool("tool_search", { query: "select:download" })
      yield* llm.text("Downloads are unavailable.")
      yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "Check whether you can download a file." }],
      })
      const hits = yield* llm.hits
      expect(hits).toHaveLength(2)
      for (const hit of hits) expect(hit.body.tools).not.toContainEqual(expect.objectContaining({ name: "download" }))
      expect(output(hits[1])).toContain("No tool matched")
    }),
    { config },
  ),
)

for (const name of ["write", "WRITE"]) {
  it.live(`truncated JSON for ${name} returns a correction without echoing raw input`, () =>
    provideTmpdirServer(
      Effect.fnUntraced(function* ({ llm }) {
        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const session = yield* sessions.create({ title: "Repair tool JSON" })
        yield* llm.push(
          reply().pendingTool(name, { content: "rejected-value", filePath: "never-create-this-file.txt" }).toolCalls(),
        )
        yield* llm.text("The call was incomplete.")
        yield* prompt.prompt({
          sessionID: session.id,
          agent: "build",
          parts: [{ type: "text", text: "Try writing a file." }],
        })
        const hits = yield* llm.hits
        expect(hits).toHaveLength(2)
        expect(output(hits[1])).toContain("JSON")
        expect(output(hits[1])).toContain("content")
        expect(output(hits[1])).toContain("filePath")
        expect(JSON.stringify(hits[1].body.input)).not.toContain("rejected-value")
      }),
      { config },
    ),
  )
}
