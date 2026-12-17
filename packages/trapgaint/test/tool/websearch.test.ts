import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { parseResponse } from "../../src/tool/mcp-websearch"
import { selectWebSearchProvider, webSearchModelName, webSearchProviderLabel } from "../../src/tool/websearch"

import { webSearchEnabled } from "../../src/tool/registry"
import { it } from "../lib/effect"

const SESSION_ID = "ses_0196aabbccddeeff001122334455"

describe("websearch provider", () => {
  test("selects a stable provider per session", () => {
    expect(selectWebSearchProvider(SESSION_ID)).toBe(selectWebSearchProvider(SESSION_ID))
  })

  test("supports an operational override", () => {
    const original = process.env.TRAPGAINT_WEBSEARCH_PROVIDER

    try {
      process.env.TRAPGAINT_WEBSEARCH_PROVIDER = "parallel"
      expect(selectWebSearchProvider(SESSION_ID)).toBe("parallel")

      process.env.TRAPGAINT_WEBSEARCH_PROVIDER = "exa"
      expect(selectWebSearchProvider(SESSION_ID)).toBe("exa")
    } finally {
      if (original === undefined) delete process.env.TRAPGAINT_WEBSEARCH_PROVIDER
      else process.env.TRAPGAINT_WEBSEARCH_PROVIDER = original
    }
  })

  test("routes to Exa when the Exa flag is enabled", () => {
    expect(selectWebSearchProvider(SESSION_ID, { exa: true, parallel: false })).toBe("exa")
  })

  test("routes to Parallel when the Parallel flag is enabled", () => {
    expect(selectWebSearchProvider(SESSION_ID, { exa: false, parallel: true })).toBe("parallel")
  })

  // It used to be `providerID === trapgaint || exa || parallel`, which meant the tool
  // vanished when the user switched to their own OpenAI or Anthropic key -- a provider
  // restriction dressed up as a credential check. Both backends answer without a key,
  // so nothing about the model or the provider decides this any more.
  test("is enabled for every provider unless explicitly disabled", () => {
    expect(webSearchEnabled()).toBe(true)
    expect(webSearchEnabled({})).toBe(true)
    expect(webSearchEnabled({ disableWebSearch: false })).toBe(true)
    expect(webSearchEnabled({ disableWebSearch: true })).toBe(false)
  })

  // Neither backend flag is required for the tool to work: with both off,
  // `selectWebSearchProvider` still returns a usable backend.
  test("has a working backend with no flags set", () => {
    const original = process.env.TRAPGAINT_WEBSEARCH_PROVIDER
    try {
      delete process.env.TRAPGAINT_WEBSEARCH_PROVIDER
      expect(["exa", "parallel"]).toContain(selectWebSearchProvider(SESSION_ID, { exa: false, parallel: false }))
    } finally {
      if (original !== undefined) process.env.TRAPGAINT_WEBSEARCH_PROVIDER = original
    }
  })

  test("uses branded labels", () => {
    expect(webSearchProviderLabel("parallel")).toBe("Parallel Web Search")
    expect(webSearchProviderLabel("exa")).toBe("Exa Web Search")
    expect(webSearchProviderLabel(undefined)).toBe("Web Search")
  })

  test("uses the provider API model id for Parallel analytics", () => {
    expect(
      webSearchModelName({
        model: {
          id: "claude-opus-4-7",
          api: { id: "claude-opus-4.7" },
        },
      }),
    ).toBe("claude-opus-4.7")
  })
})

describe("websearch MCP response parser", () => {
  const payload = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: {
      content: [
        {
          type: "text",
          text: "search results",
        },
      ],
    },
  })

  it.effect("parses plain JSON-RPC responses", () =>
    Effect.gen(function* () {
      const result = yield* parseResponse(payload)
      expect(result).toBe("search results")
    }),
  )

  it.effect("preserves links from later search results after a progress notification", () =>
    Effect.gen(function* () {
      const progress = JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: { progress: 1 } })
      const results = JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        result: {
          content: [
            { type: "text", text: "Release notes" },
            { type: "image", mimeType: "image/png", data: "" },
            { type: "text", text: "https://example.test/release-notes" },
          ],
        },
      })
      const result = yield* parseResponse(`data: ${progress}\r\n\r\ndata:${results}\r\n\r\n`)
      expect(result).toBe("Release notes\n\nhttps://example.test/release-notes")
    }),
  )

  it.effect("surfaces an MCP tool failure without presenting the error text as search results", () =>
    Effect.gen(function* () {
      const result = { isError: true, content: [{ type: "text", text: "internal details" }] }
      const failure = yield* Effect.flip(parseResponse(JSON.stringify({ jsonrpc: "2.0", id: 1, result })))
      expect(failure.message).toBe("Search provider failed")
    }),
  )

  it.effect("parses SSE JSON-RPC responses", () =>
    Effect.gen(function* () {
      const result = yield* parseResponse(`event: message\ndata: ${payload}\n\n`)
      expect(result).toBe("search results")
    }),
  )

  it.effect("ignores non-JSON SSE data frames", () =>
    Effect.gen(function* () {
      const result = yield* parseResponse(`data: [DONE]\ndata: ${payload}\n\n`)
      expect(result).toBe("search results")
    }),
  )
})
