import { createHash } from "node:crypto"
import path from "path"
import { Effect, Semaphore } from "effect"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Global } from "@trapgaint-ai/core/global"
import { Identifier } from "@/id/id"
import { InstanceState } from "@/effect/instance-state"

const JOURNAL = "journal.jsonl"
/** The script a run was given, kept beside its journal so an edit-and-resume has a source. */
export const SCRIPT = "script.ts"
const RUN = "run.json"

/** A `log()` or `phase()` call, kept so a finished run can be read back in order. */
export type Note = { readonly type: "note"; readonly kind: "log" | "phase"; readonly text: string }

/** One finished `agent()` call. `key` is what a resumed run matches against. */
export type Agent = {
  readonly type: "agent"
  readonly key: string
  readonly label: string
  readonly phase?: string
  readonly ok: boolean
  readonly value: unknown
}

export type Line = Note | Agent

/**
 * Identity of one `agent()` call: its request, hashed. A resumed run replays a recorded
 * result only for a call that asks for exactly the same thing, so an edited prompt always
 * runs live and a cache hit can never stand in for a different question.
 */
export function key(request: unknown) {
  return createHash("sha256")
    .update(JSON.stringify(request) ?? "null")
    .digest("hex")
    .slice(0, 32)
}

/** Run ids are used as directory names, so only the shape this module writes is accepted. */
const ID = /^wf_[0-9A-Za-z]+$/

function isLine(value: unknown): value is Line {
  if (typeof value !== "object" || value === null) return false
  const type = (value as { type?: unknown }).type
  return type === "note" || type === "agent"
}

function decode(text: string) {
  const lines: Line[] = []
  for (const raw of text.split("\n")) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    // A half-written last line is what a killed run leaves behind, so a run that ended
    // badly still resumes from everything before it.
    const parsed = ((): unknown => {
      try {
        return JSON.parse(trimmed)
      } catch {
        return undefined
      }
    })()
    if (isLine(parsed)) lines.push(parsed)
  }
  return lines
}

const root = Effect.gen(function* () {
  const instance = yield* InstanceState.context
  return path.join(Global.Path.data, "workflow", instance.project.id)
})

/** Where a run's journal, script, and summary live. Useful in output, so it is exported. */
export const directory = Effect.fn("Workflow.Journal.directory")(function* (id: string) {
  return path.join(yield* root, id)
})

export type Restored = {
  readonly id: string
  /** The script that run was given, so a resume can be asked for by id alone. */
  readonly script: string | undefined
  readonly results: ReadonlyArray<Agent>
  readonly notes: ReadonlyArray<Note>
}

/** Reads a prior run so its finished agent calls can be replayed instead of re-run. */
export const restore = Effect.fn("Workflow.Journal.restore")(function* (id: string) {
  if (!ID.test(id)) return yield* Effect.fail(new Error(`"${id}" is not a workflow run id.`))
  const fs = yield* FSUtil.Service
  const dir = yield* directory(id)
  const text = yield* fs.readFileStringSafe(path.join(dir, JOURNAL))
  if (text === undefined) return yield* Effect.fail(new Error(`No workflow run "${id}" was recorded here.`))
  const lines = decode(text)
  return {
    id,
    script: yield* fs.readFileStringSafe(path.join(dir, SCRIPT)),
    results: lines.filter((line): line is Agent => line.type === "agent"),
    notes: lines.filter((line): line is Note => line.type === "note"),
  } satisfies Restored
})

export type Handle = {
  readonly id: string
  readonly dir: string
  readonly record: (line: Line) => Effect.Effect<void>
  /** The next recorded result for this request, consumed. Undefined means run it live. */
  readonly cached: (key: string) => Agent | undefined
  readonly entries: () => ReadonlyArray<Line>
  readonly close: (summary: Record<string, unknown>) => Effect.Effect<void>
}

export type Options = {
  readonly script: string
  readonly name: string
  readonly args?: unknown
  readonly budget?: number
  readonly resumed?: Restored
}

/**
 * Starts a run directory. A resume reads the earlier run but writes a new one, so the run it
 * was resumed from stays intact and can be resumed again.
 */
export const open = Effect.fn("Workflow.Journal.open")(function* (options: Options) {
  const fs = yield* FSUtil.Service
  const id = Identifier.create("wf", "ascending")
  const dir = path.join(yield* root, id)
  yield* fs.ensureDir(dir)
  yield* fs.writeWithDirs(path.join(dir, SCRIPT), options.script).pipe(Effect.ignore)

  const cache = new Map<string, Agent[]>()
  // A call that failed is worth trying again rather than replaying, so only results are kept.
  for (const entry of options.resumed?.results ?? []) {
    if (!entry.ok) continue
    const bucket = cache.get(entry.key)
    if (bucket) bucket.push(entry)
    else cache.set(entry.key, [entry])
  }

  const lines: Line[] = []
  const file = path.join(dir, JOURNAL)
  const exclusive = Semaphore.makeUnsafe(1)
  // Rewrites the whole file rather than appending, because FSUtil has no append; a run tops
  // out at a thousand short lines. A disk failure loses the ability to resume, which is not
  // worth failing a finished run over, so it is ignored.
  const flush = () =>
    exclusive.withPermit(
      Effect.suspend(() => fs.writeWithDirs(file, lines.map((line) => JSON.stringify(line)).join("\n"))),
    ).pipe(Effect.ignore)

  return {
    id,
    dir,
    record: (line: Line) =>
      Effect.suspend(() => {
        lines.push(line)
        // Agent results are what a resume replays, so they reach disk as they land. Notes
        // ride along on the next one, or on close.
        return line.type === "agent" ? flush() : Effect.void
      }),
    cached: (key: string) => cache.get(key)?.shift(),
    entries: () => lines,
    close: (summary: Record<string, unknown>) =>
      Effect.gen(function* () {
        yield* flush()
        yield* fs
          .writeJson(path.join(dir, RUN), {
            id,
            name: options.name,
            ...(options.resumed ? { resumedFrom: options.resumed.id } : {}),
            ...(options.args === undefined ? {} : { args: options.args }),
            ...(options.budget === undefined ? {} : { budget: options.budget }),
            ...summary,
          })
          .pipe(Effect.ignore)
      }),
  } satisfies Handle
})

export * as Journal from "./journal"
