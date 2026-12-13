import path from "node:path"
import { Effect, Schema } from "effect"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { waitForAbort } from "@trapgaint-ai/core/process"
import { Ripgrep } from "@trapgaint-ai/core/ripgrep"
import { PositiveInt } from "@trapgaint-ai/core/schema"
import { InstanceState } from "@/effect/instance-state"
import { MessageV2 } from "@/session/message-v2"
import { assertExternalDirectoryEffect } from "./external-directory"
import { Tool } from "./tool"
import { keywords } from "./tool-match"

const parameters = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(512)).annotate({
    description: "Short question, keywords or identifier to find in this workspace.",
  }),
  limit: Schema.optional(PositiveInt).annotate({ description: "Maximum files to return (default 8, capped at 20)." }),
})
const common = new Set(
  "where what does do can we are this that which it our please show me find code file files implemented".split(" "),
)
const declaration =
  /\b(?:class|const|def|enum|fn|fun|func|function|interface|let|struct|type|val|var)\s+([\p{L}\p{N}_$]+)/u
const skip =
  /(?:^|\/)(?:\.|node_modules\/|vendor\/|dist\/|coverage\/|generated\/|build\/|target\/|id_rsa$|id_ed25519$)|\.env(?:\.|$)|\.(?:key|pem|pfx|p12|jks|keystore|lock|map|apk|jar|png|jpe?g|gif|webp|zip|gz|pdf|wasm|mp[34]|woff2?|ttf)$|\.min\.|-lock\.json$/i
const maxFiles = 2_000
const maxCandidates = 320
const maxRows = 400

export const WorkspaceSearchTool = Tool.define(
  "workspace_search",
  Effect.gen(function* () {
    const ripgrep = yield* Ripgrep.Service
    const fs = yield* FSUtil.Service
    return {
      description:
        "Find likely implementation files by question or keywords. Ranks paths, declarations and matching lines in a bounded sample of the workspace. Use grep or glob for exhaustive or exact searches.",
      parameters,
      execute: (input: typeof parameters.Type, ctx: Tool.Context) =>
        Effect.gen(function* () {
          ctx.abort.throwIfAborted()
          const enabled = MessageV2.latest(ctx.messages).user?.tools
          if (enabled?.glob === false || enabled?.grep === false || enabled?.workspace_search === false)
            throw new Error("Workspace search requires enabled glob and grep tools.")
          const title = input.query.trim()
          const words = tokenize(title)
            .filter((word) => word.length > 1 && !common.has(word))
            .slice(0, 8)
          if (!words.length)
            return {
              title,
              metadata: { count: 0, truncated: false },
              output: "Provide a specific search term or identifier.",
            }

          const cwd = (yield* InstanceState.context).directory
          // The same resources as glob and grep. Check every literal as well so joining
          // terms into a single pattern cannot evade a denial for one of them.
          const pattern = words.join("|")
          yield* ctx.ask({
            permission: "workspace_search",
            patterns: [title],
            always: ["*"],
            metadata: { query: title },
          })
          yield* ctx.ask({ permission: "glob", patterns: ["*"], always: ["*"], metadata: { pattern: "*", path: cwd } })
          yield* ctx.ask({
            permission: "grep",
            patterns: [...new Set([pattern, title, ...words])],
            always: ["*"],
            metadata: { pattern, path: cwd },
          })
          yield* assertExternalDirectoryEffect(ctx, cwd, { kind: "directory" })
          ctx.abort.throwIfAborted()

          // Use the glob/grep backend directly for structured matches, ignore rules and abort signals.
          const scope = { cwd, signal: AbortSignal.any([ctx.abort, AbortSignal.timeout(10_000)]) }
          const entries = yield* ripgrep.find({ ...scope, pattern: "*", limit: maxFiles })
          const files = entries
            .map((entry) => String(entry.path))
            .filter((file) => file.length <= 360 && !skip.test(file) && !/[\p{C}\\:*?{},]/u.test(file))
            .map((file) => ({
              file,
              rank: relevance(file, words),
              source: Number(/(?:^|\/)(?:src|lib|app)\//.test(file)),
            }))
            .sort((a, b) => b.rank - a.rank || b.source - a.source || a.file.localeCompare(b.file))
          const candidates = yield* Effect.forEach(
            files.slice(0, maxCandidates),
            (item) => {
              scope.signal.throwIfAborted()
              return fs.stat(path.join(cwd, item.file)).pipe(
                Effect.map((stat) =>
                  stat.type === "File" && stat.size <= 256 * 1024 ? { ...item, size: Number(stat.size) } : undefined,
                ),
                Effect.catch(() => Effect.succeed(undefined)),
              )
            },
            { concurrency: 8 },
          )
          const selected = new Map<string, { pathRank: number; rank: number; snippet: string }>()
          const include: string[] = []
          let bytes = 0
          // Pack literal paths into a single bounded grep call. The mobile backend accepts
          // up to 32 globs of 512 characters each, including brace alternatives.
          for (const item of candidates) {
            if (!item || bytes + item.size > 8 * 1024 * 1024) continue
            const literal = item.file.replace(/[[\]]/g, "\\$&")
            const previous = include.at(-1)
            if (previous && previous.length + literal.length < 500) include[include.length - 1] += "," + literal
            else if (include.length < 32 && literal.length < 500) include.push(literal)
            else continue
            bytes += item.size
            selected.set(item.file, { pathRank: item.rank, rank: item.rank, snippet: "" })
          }
          const matches = include.length
            ? yield* ripgrep.grep({
                ...scope,
                pattern,
                caseInsensitive: true,
                limit: maxRows,
                include: include.map((group) => (group.includes(",") ? "/{" + group + "}" : "/" + group)),
              })
            : []
          scope.signal.throwIfAborted()
          const query = new RegExp(pattern, "iu")
          for (const match of matches) {
            const item = selected.get(match.entry.path)
            if (!item) continue
            const line = match.text.trim()
            const symbol = declaration.exec(line)?.[1]
            const rank = item.pathRank + relevance(line, words) + (symbol ? relevance(symbol, words) * 2 : 0)
            if (rank <= item.rank) continue
            const at = line.search(query)
            if (at < 0) continue
            const start = Math.max(0, at - 60)
            const text = line.slice(start, start + 200).replace(/\p{C}/gu, " ")
            item.rank = rank
            item.snippet = ":" + match.line + ": " + (start ? "…" : "") + text + (start + 200 < line.length ? "…" : "")
          }
          const ranked = [...selected]
            .filter(([, item]) => item.rank > 0)
            .sort((a, b) => b[1].rank - a[1].rank || a[0].localeCompare(b[0]))
          const results = ranked.slice(0, Math.min(input.limit ?? 8, 20)).map(([file, item]) => file + item.snippet)
          const truncated =
            entries.length === maxFiles ||
            selected.size < files.length ||
            matches.length === maxRows ||
            ranked.length > results.length
          const output = results.length ? results.join("\n") : "No matches found in the searched files."
          return {
            title,
            metadata: { count: results.length, truncated },
            output: truncated ? output + "\n(Search limited. Narrow the query or use grep or glob.)" : output,
          }
        }).pipe(Effect.raceFirst(waitForAbort(ctx.abort)), Effect.orDie),
    }
  }),
)

function tokenize(text: string) {
  return keywords(text.replace(/([A-Z])([A-Z][a-z])/g, "$1 $2"))
}

function relevance(text: string, words: string[]) {
  const tokens = tokenize(text)
  const lower = text.toLowerCase()
  return words.reduce(
    (score, word) => score + (tokens.includes(word) ? 4 : word.length >= 3 && lower.includes(word) ? 1 : 0),
    0,
  )
}
