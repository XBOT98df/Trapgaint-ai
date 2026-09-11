import { afterEach, describe, expect } from "bun:test"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { Cause, Effect, Exit, Layer } from "effect"
import { Agent } from "@/agent/agent"
import { MCP } from "@/mcp"
import { MessageID, SessionID } from "@/session/schema"
import { ListMcpResourcesTool, ReadMcpResourceTool } from "@/tool/mcp-resources"
import { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(async () => {
  await disposeAllInstances()
})

function makeCtx(): Tool.Context<any> {
  return {
    sessionID: SessionID.descending(),
    messageID: MessageID.ascending(),
    agent: "build",
    abort: new AbortController().signal,
    messages: [],
    metadata() {
      return Effect.void
    },
    ask() {
      return Effect.void
    },
  }
}

/** A catalog is a flat map of URI to entry, each tagged with the server that published
 *  it — the tool's job is to turn that back into something a reader can scan. */
const catalog = {
  resources: {
    "weather://current": { client: "weather", name: "Current conditions", mimeType: "application/json" },
    "docs://readme": { client: "docs", name: "docs://readme", description: "Project readme" },
  },
  templates: {
    "weather://forecast/{city}": { client: "weather", name: "Forecast by city" },
  },
} as const

function mcpLayer(overrides: Partial<Record<"resources" | "resourceTemplates" | "readResource" | "status", any>> = {}) {
  return Layer.mock(MCP.Service, {
    resources: (server?: string) =>
      Effect.succeed(
        Object.fromEntries(
          Object.entries(catalog.resources).filter(([, entry]) => !server || entry.client === server),
        ),
      ),
    resourceTemplates: (server?: string) =>
      Effect.succeed(
        Object.fromEntries(
          Object.entries(catalog.templates).filter(([, entry]) => !server || entry.client === server),
        ),
      ),
    status: () => Effect.succeed({ weather: { status: "connected" }, docs: { status: "connected" } }),
    readResource: () => Effect.succeed(undefined),
    ...overrides,
  } as any)
}

const base = LayerNode.group([MCP.node, Truncate.node, Agent.node, CrossSpawnSpawner.node])
const it = testEffect(LayerNode.compile(base, [[MCP.node, mcpLayer()]]))

describe("list_mcp_resources", () => {
  it.instance("groups the catalog by server and keeps templates apart", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ListMcpResourcesTool).init()
      const result = yield* tool.execute({}, makeCtx())

      expect(result.metadata).toMatchObject({ servers: ["docs", "weather"], resources: 2, templates: 1 })
      expect(result.title).toBe("3 resources")
      expect(result.output).toContain("weather://current  (Current conditions — application/json)")
      // A name that only repeats the URI is not worth a second column.
      expect(result.output).toContain("docs://readme  (Project readme)")
      expect(result.output).toContain("templates:")
      expect(result.output).toContain("weather://forecast/{city}")
      expect(result.output).toContain("read_mcp_resource({ server, uri })")
    }),
  )

  it.instance("narrows to one server when asked", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ListMcpResourcesTool).init()
      const result = yield* tool.execute({ server: "docs" }, makeCtx())

      expect(result.metadata).toMatchObject({ servers: ["docs"], resources: 1, templates: 0 })
      expect(result.output).not.toContain("weather")
    }),
  )
})

const withNothingPublished = testEffect(
  LayerNode.compile(base, [
    [MCP.node, mcpLayer({ resources: () => Effect.succeed({}), resourceTemplates: () => Effect.succeed({}) })],
  ]),
)

const withNoServers = testEffect(
  LayerNode.compile(base, [
    [
      MCP.node,
      mcpLayer({
        resources: () => Effect.succeed({}),
        resourceTemplates: () => Effect.succeed({}),
        status: () => Effect.succeed({}),
      }),
    ],
  ]),
)

describe("list_mcp_resources with an empty catalog", () => {
  // Tool-only MCP servers are the common case, so "nothing here" has to be an answer
  // rather than an error — and it has to distinguish the two reasons for it.
  withNothingPublished.instance("says which servers are connected but publish nothing", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ListMcpResourcesTool).init()
      const result = yield* tool.execute({}, makeCtx())

      expect(result.metadata).toMatchObject({ servers: [], resources: 0, templates: 0 })
      expect(result.output).toContain("No connected MCP server publishes resources")
      expect(result.output).toContain("weather, docs")
    }),
  )

  withNothingPublished.instance("blames the named server when one was named", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ListMcpResourcesTool).init()
      const result = yield* tool.execute({ server: "weather" }, makeCtx())

      expect(result.output).toBe('MCP server "weather" publishes no resources.')
    }),
  )

  withNoServers.instance("tells no servers from no resources", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ListMcpResourcesTool).init()
      const result = yield* tool.execute({}, makeCtx())

      expect(result.output).toBe("No MCP servers are connected.")
    }),
  )
})

const reading = (contents: unknown) =>
  testEffect(LayerNode.compile(base, [[MCP.node, mcpLayer({ readResource: () => Effect.succeed({ contents }) })]]))

const oneText = reading([{ uri: "docs://readme", mimeType: "text/markdown", text: "# Readme\n\nHello." }])
const twoTexts = reading([
  { uri: "docs://a", mimeType: "text/plain", text: "first" },
  { uri: "docs://b", mimeType: "text/plain", text: "second" },
])
const binary = reading([{ uri: "img://logo", mimeType: "image/png", blob: "AAAA".repeat(64) }])
const nothing = reading([])
const missing = testEffect(LayerNode.compile(base, [[MCP.node, mcpLayer()]]))

describe("read_mcp_resource", () => {
  oneText.instance("a single text part is the output, with no wrapper to read past", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ReadMcpResourceTool).init()
      const result = yield* tool.execute({ server: "docs", uri: "docs://readme" }, makeCtx())

      expect(result.output).toBe("# Readme\n\nHello.")
      expect(result.title).toBe("docs://readme")
      expect(result.metadata).toMatchObject({
        server: "docs",
        uri: "docs://readme",
        parts: 1,
        mimeType: "text/markdown",
        bytes: 16,
      })
    }),
  )

  twoTexts.instance("several parts are labelled, because their own URIs are the difference", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ReadMcpResourceTool).init()
      const result = yield* tool.execute({ server: "docs", uri: "docs://pair" }, makeCtx())

      expect(result.output).toContain('<resource uri="docs://a">\nfirst\n</resource>')
      expect(result.output).toContain('<resource uri="docs://b">\nsecond\n</resource>')
      expect(result.metadata).toMatchObject({ parts: 2, bytes: 11 })
    }),
  )

  binary.instance("describes a blob rather than pasting it", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ReadMcpResourceTool).init()
      const result = yield* tool.execute({ server: "docs", uri: "img://logo" }, makeCtx())

      expect(result.output).toBe("[binary content: image/png, 192 bytes]")
      expect(result.output).not.toContain("AAAA")
      expect(result.metadata).toMatchObject({ parts: 1, mimeType: "image/png", bytes: 192 })
    }),
  )

  nothing.instance("an empty resource is empty, not an error", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ReadMcpResourceTool).init()
      const result = yield* tool.execute({ server: "docs", uri: "docs://void" }, makeCtx())

      expect(result.output).toBe("docs://void is empty.")
      expect(result.metadata).toMatchObject({ parts: 0 })
    }),
  )

  missing.instance("points at the catalog when the read comes back with nothing at all", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* ReadMcpResourceTool).init()
      const exit = yield* Effect.exit(tool.execute({ server: "docs", uri: "docs://gone" }, makeCtx()))

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        const error = Cause.squash(exit.cause) as Error
        expect(error.message).toContain('Could not read docs://gone from MCP server "docs"')
        expect(error.message).toContain("list_mcp_resources")
      }
    }),
  )
})
