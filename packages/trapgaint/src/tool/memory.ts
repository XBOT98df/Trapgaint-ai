import path from "path"
import { Effect, Schema } from "effect"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Global } from "@trapgaint-ai/core/global"
import { InstanceState } from "@/effect/instance-state"
import DESCRIPTION from "./memory.txt"
import * as Tool from "./tool"

const INDEX = "MEMORY.md"
const MAX_BYTES = 64 * 1024

export const Parameters = Schema.Struct({
  action: Schema.Literals(["list", "read", "write", "delete"]).annotate({
    description:
      '"list" shows the index and every file, "read" returns one file, "write" creates or replaces one, "delete" removes one.',
  }),
  name: Schema.optional(Schema.String).annotate({
    description:
      'File name, without a directory — for example "deploy-runbook.md". Required for read, write, and delete.',
  }),
  content: Schema.optional(Schema.String).annotate({
    description: 'The full new contents of the file. Required for "write"; it replaces what was there.',
  }),
})

type Metadata = {
  action: string
  name?: string
  files: number
  bytes?: number
}

/** Memory names become filenames, so they are kept boring on purpose: no
 *  directories, no traversal, no surprises about where a write landed. */
function sanitize(input: string) {
  const base = path.basename(input.trim()).replaceAll(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-.]+/, "")
  if (!base) return undefined
  return base.endsWith(".md") ? base : `${base}.md`
}

export const MemoryTool = Tool.define<typeof Parameters, Metadata, FSUtil.Service>(
  "memory",
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          // Resolve the name before asking. The ask used to be built from the raw input
          // while the write landed on sanitize(input), so "notes", "./sub/notes.md" and
          // "../../notes" all touched notes.md but handed the ruleset three different
          // patterns — a rule naming one spelling missed the others, in both directions,
          // and the prompt named a file that was not the one about to change.
          const name = params.name ? sanitize(params.name) : undefined

          yield* ctx.ask({
            permission: "memory",
            patterns: [`${params.action}:${name ?? "*"}`, params.action, "*"],
            always: [`${params.action}:*`],
            metadata: { action: params.action, name },
          })

          const instance = yield* InstanceState.context
          const dir = path.join(Global.Path.data, "memory", instance.project.id)
          yield* fs.ensureDir(dir).pipe(Effect.orDie)

          const names = yield* fs
            .glob("*.md", { cwd: dir })
            .pipe(Effect.map((items) => items.toSorted()), Effect.catch(() => Effect.succeed([] as string[])))
          const files = names.filter((name) => name !== INDEX)

          if (params.action === "list") {
            const index = yield* fs.readFileStringSafe(path.join(dir, INDEX)).pipe(Effect.orElseSucceed(() => undefined))
            if (files.length === 0 && !index) {
              return {
                title: "No memory yet",
                metadata: { action: params.action, files: 0 },
                output: [
                  `Memory for this project is empty (${dir}).`,
                  "",
                  'Write something worth carrying between sessions with memory({ action: "write", name, content }) — a decision and why, a preference the user stated, a fact about this project that the code does not record.',
                ].join("\n"),
              }
            }
            return {
              title: `${files.length} memor${files.length === 1 ? "y" : "ies"}`,
              metadata: { action: params.action, files: files.length },
              output: [
                index ? `${INDEX}:\n${index.trim()}\n` : undefined,
                files.length ? `Files:\n${files.map((name) => `- ${name}`).join("\n")}` : "No files besides the index.",
                "",
                'Read one with memory({ action: "read", name }).',
              ]
                .filter((line) => line !== undefined)
                .join("\n"),
            }
          }

          if (!name) {
            throw new Error(`memory ${params.action} needs a name — one of: ${files.join(", ") || "the store is empty"}`)
          }
          const target = path.join(dir, name)

          if (params.action === "read") {
            const content = yield* fs.readFileStringSafe(target).pipe(Effect.orElseSucceed(() => undefined))
            if (content === undefined) {
              throw new Error(
                `No memory named ${name}. Existing: ${[INDEX, ...files].filter(Boolean).join(", ") || "none"}`,
              )
            }
            return {
              title: name,
              metadata: { action: params.action, name, files: files.length, bytes: content.length },
              output: content,
            }
          }

          if (params.action === "delete") {
            if (!(yield* fs.isFile(target))) {
              throw new Error(`No memory named ${name}. Existing: ${files.join(", ") || "none"}`)
            }
            yield* fs.remove(target).pipe(Effect.orDie)
            return {
              title: `Deleted ${name}`,
              metadata: { action: params.action, name, files: Math.max(0, files.length - 1) },
              output: [
                `Deleted ${name}.`,
                `${INDEX} is not updated automatically — if it points at this file, rewrite it.`,
              ].join("\n"),
            }
          }

          const content = params.content
          if (content === undefined) throw new Error('memory write needs "content" — it replaces the whole file.')
          if (content.length > MAX_BYTES) {
            throw new Error(
              `That is ${content.length} characters; a memory file is capped at ${MAX_BYTES}. Keep one fact per file and split the rest.`,
            )
          }
          const existed = yield* fs.isFile(target)
          yield* fs.writeWithDirs(target, content).pipe(Effect.orDie)

          return {
            title: `${existed ? "Updated" : "Wrote"} ${name}`,
            metadata: {
              action: params.action,
              name,
              files: existed ? files.length : files.length + 1,
              bytes: content.length,
            },
            output: [
              `${existed ? "Replaced" : "Created"} ${name} (${content.length} characters).`,
              name === INDEX
                ? undefined
                : `Add a one-line pointer to it in ${INDEX} so a future session knows it exists.`,
            ]
              .filter((line) => line !== undefined)
              .join("\n"),
          }
        }),
    }
  }),
)
