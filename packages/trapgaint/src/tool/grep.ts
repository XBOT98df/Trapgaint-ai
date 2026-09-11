import path from "path"
import { Effect, Schema } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { NonNegativeInt } from "@trapgaint-ai/core/schema"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Ripgrep } from "@trapgaint-ai/core/ripgrep"
import { assertExternalDirectoryEffect } from "./external-directory"
import DESCRIPTION from "./grep.txt"
import * as Tool from "./tool"

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 1000
const TRUNCATED = "(Results truncated. Consider using a more specific path or pattern.)"

export const Parameters = Schema.Struct({
  pattern: Schema.String.annotate({ description: "The regex pattern to search for in file contents" }),
  path: Schema.optional(Schema.String).annotate({
    description: "File or directory to search in. Defaults to the current working directory.",
  }),
  include: Schema.optional(Schema.String).annotate({
    description:
      'File pattern to include in the search (e.g. "*.js", "*.{ts,tsx}"). Space- or comma-separated patterns are all applied.',
  }),
  glob: Schema.optional(Schema.String).annotate({ description: "Alias for include (rg --glob)." }),
  type: Schema.optional(Schema.String).annotate({
    description:
      'File type to search (rg --type), e.g. "ts", "js", "py", "rust", "go". Cheaper than include for standard types.',
  }),
  output_mode: Schema.optional(Schema.Literals(["content", "files_with_matches", "count"])).annotate({
    description:
      '"content" (default) returns matching lines and supports -A/-B/-C context, "files_with_matches" returns only file paths, "count" returns per-file match counts.',
  }),
  "-A": Schema.optional(NonNegativeInt).annotate({
    description: "Lines of trailing context after each match (rg -A). Content mode only.",
  }),
  "-B": Schema.optional(NonNegativeInt).annotate({
    description: "Lines of leading context before each match (rg -B). Content mode only.",
  }),
  "-C": Schema.optional(NonNegativeInt).annotate({
    description: "Lines of context on both sides of each match (rg -C). Content mode only; wins over -A and -B.",
  }),
  context: Schema.optional(NonNegativeInt).annotate({ description: "Alias for -C." }),
  "-i": Schema.optional(Schema.Boolean).annotate({ description: "Case-insensitive search (rg -i)." }),
  "-n": Schema.optional(Schema.Boolean).annotate({
    description: "Show line numbers in content mode. Defaults to true.",
  }),
  multiline: Schema.optional(Schema.Boolean).annotate({
    description:
      "Let the pattern span lines and let `.` match newlines (rg -U --multiline-dotall). Defaults to false.",
  }),
  head_limit: Schema.optional(NonNegativeInt).annotate({
    description: `Keep only the first N results: lines in content mode, files or counts otherwise. Defaults to ${DEFAULT_LIMIT}, caps at ${MAX_LIMIT}.`,
  }),
  offset: Schema.optional(NonNegativeInt).annotate({
    description: "Skip the first N results before applying head_limit, so a truncated search can be paged through.",
  }),
})

export type Params = Schema.Schema.Type<typeof Parameters>

/** Split one include/glob string into the several globs ripgrep wants, keeping brace groups intact. */
const toGlobs = (value: string | undefined) =>
  (value ?? "")
    .split(/\s+/u)
    .flatMap((item) => (item.includes("{") && item.includes("}") ? [item] : item.split(",")))
    .filter((item) => item.length > 0)

const toWindow = (params: Params) => {
  const requested = params.head_limit ?? DEFAULT_LIMIT
  return { offset: params.offset ?? 0, limit: Math.min(requested === 0 ? MAX_LIMIT : requested, MAX_LIMIT) }
}

const plural = (count: number, singular: string, suffix = "es") => `${count} ${singular}${count === 1 ? "" : suffix}`

export const GrepTool = Tool.define(
  "grep",
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const ripgrep = yield* Ripgrep.Service
    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Params, ctx: Tool.Context) =>
        Effect.gen(function* () {
          const mode = params.output_mode ?? "content"
          const empty = {
            title: params.pattern,
            metadata: { matches: 0, files: 0, mode, truncated: false },
            output: "No files found",
          }
          if (!params.pattern) {
            throw new Error("pattern is required")
          }

          yield* ctx.ask({
            permission: "grep",
            patterns: [params.pattern],
            always: ["*"],
            metadata: {
              pattern: params.pattern,
              path: params.path,
              include: params.glob ?? params.include,
              ...(params.type && { type: params.type }),
              ...(mode !== "content" && { output_mode: mode }),
            },
          })

          const ins = yield* InstanceState.context
          const requested = path.isAbsolute(params.path ?? ins.directory)
            ? (params.path ?? ins.directory)
            : path.join(ins.directory, params.path ?? ".")
          const requestedInfo = yield* fs.stat(requested).pipe(Effect.catch(() => Effect.succeed(undefined)))
          yield* assertExternalDirectoryEffect(ctx, requested, {
            bypass: false,
            kind: requestedInfo?.type === "Directory" ? "directory" : "file",
          })

          const search = FSUtil.resolve(requested)
          const info = yield* fs.stat(search).pipe(Effect.catch(() => Effect.succeed(undefined)))
          const directory = info?.type === "Directory"
          const root = requestedInfo?.type === "Directory" ? requested : path.dirname(requested)
          const absolute = (relative: string) => path.resolve(root, relative)

          const { offset, limit } = toWindow(params)
          const filter = {
            cwd: directory ? search : path.dirname(search),
            pattern: params.pattern,
            file: directory ? undefined : path.basename(search),
            include: toGlobs(params.glob ?? params.include),
            type: params.type,
            caseInsensitive: params["-i"],
            multiline: params.multiline,
            limit: offset + limit,
          }

          if (mode === "files_with_matches") {
            const found = yield* ripgrep.grepFiles(filter)
            const truncated = found.length >= filter.limit
            const rows = found.slice(offset)
            if (rows.length === 0) return empty
            const output = [
              `Found ${plural(rows.length, "file", "s")}${truncated ? " (more files available)" : ""}`,
              ...rows.map((entry) => absolute(entry.path)),
            ]
            if (truncated) output.push("", TRUNCATED)
            return {
              title: params.pattern,
              metadata: { matches: rows.length, files: rows.length, mode, truncated },
              output: output.join("\n"),
            }
          }

          if (mode === "count") {
            const counted = yield* ripgrep.grepCount(filter)
            const truncated = counted.length >= filter.limit
            const rows = counted.slice(offset)
            if (rows.length === 0) return empty
            const total = rows.reduce((sum, row) => sum + row.count, 0)
            const output = [
              `Found ${plural(total, "match")} across ${plural(rows.length, "file", "s")}${truncated ? " (more files available)" : ""}`,
              ...rows.map((row) => `${absolute(row.entry.path)}: ${row.count}`),
            ]
            if (truncated) output.push("", TRUNCATED)
            return {
              title: params.pattern,
              metadata: { matches: total, files: rows.length, mode, truncated },
              output: output.join("\n"),
            }
          }

          const around = params.context ?? params["-C"]
          const result = yield* ripgrep.grep({
            ...filter,
            before: around ?? params["-B"],
            after: around ?? params["-A"],
          })
          const truncated = result.length >= filter.limit
          const rows = result.slice(offset)
          if (rows.length === 0) return empty

          const numbered = params["-n"] ?? true
          const matches = rows.filter((row) => row.submatches.length > 0).length
          const files = new Set(rows.map((row) => row.entry.path)).size
          const output = [`Found ${plural(matches, "match")}${truncated ? " (more matches available)" : ""}`]

          let current = ""
          for (const row of rows) {
            const file = absolute(row.entry.path)
            if (current !== file) {
              if (current !== "") output.push("")
              current = file
              output.push(`${file}:`)
            }
            const text = row.text.replace(/\r?\n+$/u, "")
            output.push(numbered ? `  Line ${row.line}${row.submatches.length > 0 ? ":" : "-"} ${text}` : `  ${text}`)
          }

          if (truncated) {
            output.push("")
            output.push(TRUNCATED)
          }

          return {
            title: params.pattern,
            metadata: { matches, files, mode, truncated },
            output: output.join("\n"),
          }
        }).pipe(Effect.orDie),
    }
  }),
)
