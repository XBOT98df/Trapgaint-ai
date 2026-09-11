import type { JSONSchema7 } from "@ai-sdk/provider"
import { Effect, Schema } from "effect"
import { DeferredTools } from "./deferred"
import DESCRIPTION from "./tool-search.txt"
import * as Tool from "./tool"

export const Parameters = Schema.Struct({
  query: Schema.String.annotate({
    description:
      "What to look up. `select:name_one,name_two` for exact names, plain words for a ranked keyword search, `+term` to require a term.",
  }),
  limit: Schema.optional(Schema.Number).annotate({
    description: "Maximum number of tool definitions to return (default 5, max 20).",
  }),
})

export type CatalogEntry = {
  name: string
  description: string
  parameters: JSONSchema7
  /** Where the tool comes from, so the model can tell a local tool from a remote one. */
  source: "builtin" | "custom" | "mcp"
  /** True when the tool's schema is withheld from the request until searched for. */
  deferred: boolean
}

type Metadata = {
  query: string
  matched: string[]
  activated: string[]
  total: number
}

const DEFAULT_LIMIT = 5
const MAX_LIMIT = 20
const SELECT_PREFIX = "select:"

type Query = {
  select: string[]
  required: string[]
  keywords: string[]
}

export function parseQuery(raw: string): Query {
  const trimmed = raw.trim()
  const select: string[] = []
  const required: string[] = []
  const keywords: string[] = []

  for (const token of trimmed.split(/\s+/).filter(Boolean)) {
    const lower = token.toLowerCase()
    if (lower.startsWith(SELECT_PREFIX)) {
      for (const name of token.slice(SELECT_PREFIX.length).split(",")) {
        const clean = name.trim().toLowerCase()
        if (clean) select.push(clean)
      }
      continue
    }
    if (token.startsWith("+") && token.length > 1) {
      required.push(lower.slice(1))
      continue
    }
    keywords.push(lower)
  }

  return { select, required, keywords }
}

function haystack(entry: CatalogEntry) {
  return `${entry.name}\n${entry.description}`.toLowerCase()
}

/**
 * Name hits outrank description hits, and a whole-word hit outranks a substring,
 * so `query` finds the query tool rather than every tool whose prose mentions
 * querying.
 */
function score(entry: CatalogEntry, keywords: string[]) {
  const name = entry.name.toLowerCase()
  const description = entry.description.toLowerCase()
  let total = 0
  for (const keyword of keywords) {
    if (name === keyword) total += 10
    else if (name.split(/[^a-z0-9]+/).includes(keyword)) total += 6
    else if (name.includes(keyword)) total += 4
    else if (description.includes(keyword)) total += 1
  }
  return total
}

export function search(entries: CatalogEntry[], raw: string, limit: number) {
  const query = parseQuery(raw)

  const eligible = entries.filter((entry) => {
    const text = haystack(entry)
    return query.required.every((term) => text.includes(term))
  })

  if (query.select.length) {
    const wanted = new Set(query.select)
    const exact = eligible.filter((entry) => wanted.has(entry.name.toLowerCase()))
    // `select:` is an assertion about names, so a miss should not silently turn
    // into a keyword search across the catalog.
    if (exact.length || !query.keywords.length) return exact.slice(0, limit)
  }

  if (!query.keywords.length) return eligible.slice(0, limit)

  return eligible
    .map((entry) => ({ entry, rank: score(entry, query.keywords) }))
    .filter((item) => item.rank > 0)
    .toSorted((a, b) => b.rank - a.rank || a.entry.name.localeCompare(b.entry.name))
    .slice(0, limit)
    .map((item) => item.entry)
}

function render(entries: CatalogEntry[]) {
  return [
    "<functions>",
    ...entries.map((entry) =>
      [
        "<function>",
        JSON.stringify({
          name: entry.name,
          description: entry.description,
          source: entry.source,
          parameters: entry.parameters,
        }),
        "</function>",
      ].join(""),
    ),
    "</functions>",
  ].join("\n")
}

/**
 * Built through a factory rather than at module scope because the catalog lives
 * in the tool registry; importing the registry here would close the loop.
 */
export function makeToolSearch(input: { catalog: (agent: string) => Effect.Effect<CatalogEntry[]> }) {
  return Tool.define<typeof Parameters, Metadata, never>(
    "tool_search",
    Effect.succeed({
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "tool_search",
            patterns: ["*"],
            always: ["*"],
            metadata: { query: params.query },
          })

          const limit = Math.max(1, Math.min(Math.trunc(params.limit ?? DEFAULT_LIMIT) || DEFAULT_LIMIT, MAX_LIMIT))
          const entries = yield* input.catalog(ctx.agent)
          const matched = search(entries, params.query, limit)
          const activated = DeferredTools.activate(
            ctx.sessionID,
            matched.filter((entry) => entry.deferred).map((entry) => entry.name),
          )

          if (matched.length === 0) {
            const deferred = entries.filter((entry) => entry.deferred)
            const hint = deferred.length
              ? `Tools awaiting a lookup: ${deferred
                  .map((entry) => entry.name)
                  .toSorted()
                  .slice(0, 40)
                  .join(", ")}`
              : "Every available tool is already described in full, so there is nothing further to fetch."
            return {
              title: `no match for "${params.query}"`,
              metadata: { query: params.query, matched: [], activated: [], total: entries.length },
              output: [`No tool matched "${params.query}" out of ${entries.length} available.`, hint].join("\n\n"),
            }
          }

          const output = [render(matched)]
          if (activated.length)
            output.push(
              `${activated.length === 1 ? "This tool is" : "These tools are"} now callable from your next step: ${activated.join(", ")}.`,
            )

          return {
            title: matched.length === 1 ? matched[0]!.name : `${matched.length} tools`,
            metadata: {
              query: params.query,
              matched: matched.map((entry) => entry.name),
              activated,
              total: entries.length,
            },
            output: output.join("\n\n"),
          }
        }),
    }),
  )
}
