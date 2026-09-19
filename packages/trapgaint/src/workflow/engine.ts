import { Effect, Schema } from "effect"
import { CodeMode, Tool as SandboxTool, toolError } from "@trapgaint-ai/codemode"
import { Journal } from "./journal"
import type { Meta } from "./meta"
import { Prelude } from "./prelude"

/** Runaway-loop backstop, far above any real workflow. Matches Claude Code's ceiling. */
export const AGENT_LIMIT = 1000

/**
 * How many agents actually run at once. The interpreter forks each tool call behind a
 * semaphore of this size (`TOOL_CALL_CONCURRENCY` in packages/codemode), so a `parallel` over
 * a hundred items still completes -- only this many are in flight at a time.
 */
export const CONCURRENCY = 8

/** Every key `agent()`'s second argument may carry. Anything else is an authoring mistake. */
export const OPTION_KEYS = ["label", "phase", "schema", "model", "effort", "isolation", "agentType"] as const

/** One `agent()` call, as the host sees it. */
export type Request = {
  readonly prompt: string
  readonly label: string
  readonly phase?: string
  readonly agentType?: string
  readonly model?: string
  readonly effort?: string
  readonly schema?: unknown
}

/** What a spawn reports back. `ok: false` reaches the script as `null`. */
export type Spawned = {
  readonly ok: boolean
  readonly value: unknown
  readonly tokens?: number
  readonly message?: string
}

export type Spawn = (request: Request, index: number) => Effect.Effect<Spawned>

export type Event =
  | { readonly type: "phase"; readonly title: string }
  | { readonly type: "log"; readonly text: string }
  | {
      readonly type: "agent"
      readonly index: number
      readonly label: string
      readonly phase?: string
      readonly state: "running" | "done" | "failed" | "cached"
    }

export type Options = {
  /** The script as the author wrote it, kept in the run directory for resume. */
  readonly script: string
  /** The same script with `export` keywords blanked, ready for the interpreter. */
  readonly code: string
  readonly meta: Meta
  readonly spawn: Spawn
  /** Runs another workflow inline. Absent means this run is already a nested one. */
  readonly nested?: (input: {
    readonly name?: string
    readonly scriptPath?: string
    readonly args: unknown
  }) => Effect.Effect<Spawned>
  readonly args?: unknown
  readonly budget?: number
  readonly timeoutMs?: number
  /** Options this session permits. Defaults to all of them. */
  readonly allow?: Allow
  readonly resume?: Journal.Restored
  readonly onEvent?: (event: Event) => Effect.Effect<void>
  readonly abort?: AbortSignal
}

export type Outcome = {
  readonly run: string
  readonly dir: string
  readonly ok: boolean
  /** The script's return value on success. */
  readonly value: unknown
  /** Why it failed, when it did. */
  readonly message?: string
  readonly agents: number
  readonly replayed: number
  readonly failed: number
  readonly tokens: number
  /** Authoring mistakes the script may have swallowed. A run with any of these has failed. */
  readonly fatal: ReadonlyArray<string>
  /** Why individual agents failed, for the first few that did. */
  readonly problems: ReadonlyArray<string>
  /** Anything the script wrote with `console.log`. */
  readonly logs: ReadonlyArray<string>
  readonly notes: ReadonlyArray<Journal.Note>
}

/** Identity of a call for resume: what it asks for, not how it is displayed. */
function identity(request: Request) {
  return Journal.key({
    prompt: request.prompt,
    agentType: request.agentType ?? null,
    model: request.model ?? null,
    effort: request.effort ?? null,
    schema: request.schema ?? null,
  })
}

/** A short display name for a call the author did not label. */
function derive(prompt: string) {
  const line = prompt.split("\n").find((text) => text.trim()) ?? "agent"
  const trimmed = line.trim()
  return trimmed.length > 60 ? `${trimmed.slice(0, 57)}...` : trimmed
}

/** Options the session allows. A disabled one is rejected by name rather than ignored. */
export type Allow = { readonly schema: boolean; readonly model: boolean; readonly effort: boolean }

type Checked = { readonly ok: true; readonly request: Request } | { readonly ok: false; readonly message: string }

/**
 * Validates one `agent()` call. Every rejection here is an authoring mistake rather than a
 * failed agent, so the caller marks it fatal: a typed option name that was silently dropped
 * would leave a script quietly doing the wrong work.
 */
function check(prompt: unknown, opts: unknown, allow: Allow): Checked {
  if (typeof prompt !== "string" || prompt.trim() === "") {
    return { ok: false, message: "agent(prompt, opts) needs a non-empty prompt string." }
  }
  if (typeof opts !== "object" || opts === null || Array.isArray(opts)) {
    return { ok: false, message: "agent(prompt, opts): the second argument must be an object of options." }
  }
  const given = opts as Record<string, unknown>
  const unsupported = Object.keys(given).filter((key) => !OPTION_KEYS.includes(key as (typeof OPTION_KEYS)[number]))
  if (unsupported.length > 0) {
    return {
      ok: false,
      message: `agent() does not take ${unsupported.map((key) => `\`${key}\``).join(", ")}. Supported options: ${OPTION_KEYS.join(", ")}.`,
    }
  }
  if (given.isolation !== undefined) {
    return {
      ok: false,
      message:
        "agent() cannot run an agent in its own git worktree here. Drop `isolation` and give each agent distinct paths to write.",
    }
  }
  const text = (key: "label" | "phase" | "model" | "effort" | "agentType") => {
    const value = given[key]
    if (value === undefined || value === null) return undefined
    return typeof value === "string" && value.trim() !== "" ? value.trim() : ""
  }
  for (const key of ["label", "phase", "model", "effort", "agentType"] as const) {
    if (text(key) === "") return { ok: false, message: `agent() option \`${key}\` must be a non-empty string.` }
  }
  if (given.schema !== undefined && (typeof given.schema !== "object" || given.schema === null)) {
    return { ok: false, message: "agent() option `schema` must be a JSON Schema object." }
  }
  if (given.schema !== undefined && !allow.schema) {
    return { ok: false, message: "agent() option `schema` is not available in this session." }
  }
  if (given.model !== undefined && !allow.model) {
    return { ok: false, message: "agent() option `model` is not available in this session." }
  }
  if (given.effort !== undefined && !allow.effort) {
    return { ok: false, message: "agent() option `effort` is not available in this session." }
  }
  const prompted = prompt.trim()
  return {
    ok: true,
    request: {
      prompt: prompted,
      label: text("label") ?? derive(prompted),
      ...(text("phase") ? { phase: text("phase") } : {}),
      ...(text("agentType") ? { agentType: text("agentType") } : {}),
      ...(text("model") ? { model: text("model") } : {}),
      ...(text("effort") ? { effort: text("effort") } : {}),
      ...(given.schema !== undefined ? { schema: given.schema } : {}),
    },
  }
}

/** `budget.remaining()` with no ceiling set. Infinity is not a JSON value; this compares the same. */
const UNBOUNDED = Number.MAX_SAFE_INTEGER

/** Shifts a diagnostic's line back onto the author's own source, prelude included. */
function reline(text: string) {
  return text.replaceAll(/\(line (\d+), col (\d+)\)/g, (_match, line: string, column: string) => {
    return `(line ${Math.max(1, Number(line) - Prelude.LINES)}, col ${column})`
  })
}

/**
 * Runs one workflow script: the API in scope, the agents it spawns, the journal it leaves
 * behind. Spawning is injected so the orchestration can be exercised without a model.
 */
export const run = Effect.fn("Workflow.run")(function* (options: Options) {
  const allow = options.allow ?? { schema: true, model: true, effort: true }
  const journal = yield* Journal.open({
    script: options.script,
    name: options.meta.name,
    args: options.args,
    ...(options.budget === undefined ? {} : { budget: options.budget }),
    ...(options.resume ? { resumed: options.resume } : {}),
  })

  let phase: string | undefined
  let started = 0
  let replayed = 0
  let failed = 0
  let tokens = 0
  const fatal: string[] = []
  const problems: string[] = []
  const notes: Journal.Note[] = []
  const emit = (event: Event) => options.onEvent?.(event) ?? Effect.void

  const agent = SandboxTool.make({
    description: "Spawn one subagent. Returns its result, or null when the agent failed.",
    input: Schema.Struct({ prompt: Schema.Unknown, options: Schema.Unknown }),
    run: (input) =>
      Effect.gen(function* () {
        const checked = check(input.prompt, input.options, allow)
        if (!checked.ok) {
          // Recorded as well as rejected: `parallel` turns a rejection into `null`, and a
          // script quietly collecting nulls because of a mistyped option must not read as a
          // run that found nothing.
          if (!fatal.includes(checked.message)) fatal.push(checked.message)
          return yield* Effect.fail(toolError(checked.message))
        }
        if (started >= AGENT_LIMIT) {
          return yield* Effect.fail(toolError(`This workflow has already spawned ${AGENT_LIMIT} agents.`))
        }
        if (options.budget !== undefined && tokens >= options.budget) {
          return yield* Effect.fail(
            toolError(`The token budget for this workflow (${options.budget}) is spent; no further agents will run.`),
          )
        }

        const resolved = checked.request.phase ?? phase
        const request: Request = { ...checked.request, ...(resolved ? { phase: resolved } : {}) }
        const index = started
        started += 1
        const key = identity(request)
        const shown = { index, label: request.label, ...(request.phase ? { phase: request.phase } : {}) }
        const written = { key, label: request.label, ...(request.phase ? { phase: request.phase } : {}) }

        const recorded = journal.cached(key)
        if (recorded) {
          replayed += 1
          yield* emit({ type: "agent", ...shown, state: "cached" })
          yield* journal.record({ type: "agent", ...written, ok: true, value: recorded.value })
          return recorded.value
        }

        yield* emit({ type: "agent", ...shown, state: "running" })
        const outcome = yield* options.spawn(request, index)
        tokens += outcome.tokens ?? 0
        if (!outcome.ok) {
          failed += 1
          if (outcome.message && problems.length < 5) problems.push(`${request.label}: ${outcome.message}`)
        }
        yield* emit({ type: "agent", ...shown, state: outcome.ok ? "done" : "failed" })
        const value = outcome.ok ? outcome.value : null
        yield* journal.record({ type: "agent", ...written, ok: outcome.ok, value })
        return value
      }),
  })

  // Never fails: `log()` and `phase()` are fire-and-forget, and the interpreter turns an
  // un-awaited rejection into a program failure.
  const note = SandboxTool.make({
    description: "Record a log line, or start a phase that later agents are grouped under.",
    input: Schema.Struct({ kind: Schema.Literals(["log", "phase"]), text: Schema.String }),
    run: (input) =>
      Effect.gen(function* () {
        const text = input.text.trim().slice(0, 2000)
        if (text === "") return null
        if (input.kind === "phase") phase = text
        const entry = { type: "note" as const, kind: input.kind, text }
        notes.push(entry)
        yield* journal.record(entry)
        yield* emit(input.kind === "phase" ? { type: "phase", title: text } : { type: "log", text })
        return null
      }),
  })

  const nested = SandboxTool.make({
    description: "Run another workflow inline as a sub-step and return what it returns.",
    input: Schema.Struct({ ref: Schema.Unknown, args: Schema.Unknown }),
    run: (input) =>
      Effect.gen(function* () {
        if (!options.nested) {
          return yield* Effect.fail(
            toolError("workflow() cannot be nested more than one level deep. Call it from the top-level script."),
          )
        }
        const ref = input.ref
        const path =
          typeof ref === "object" && ref !== null && typeof (ref as { scriptPath?: unknown }).scriptPath === "string"
            ? (ref as { scriptPath: string }).scriptPath.trim()
            : undefined
        const name = typeof ref === "string" ? ref.trim() : undefined
        if (!name && !path) {
          return yield* Effect.fail(
            toolError('workflow(nameOrRef) takes a saved workflow name or { scriptPath: "..." }.'),
          )
        }
        if (started >= AGENT_LIMIT) {
          return yield* Effect.fail(toolError(`This workflow has already spawned ${AGENT_LIMIT} agents.`))
        }
        const outcome = yield* options.nested({
          ...(name ? { name } : {}),
          ...(path ? { scriptPath: path } : {}),
          args: input.args ?? undefined,
        })
        tokens += outcome.tokens ?? 0
        started += 1
        if (!outcome.ok) {
          failed += 1
          return yield* Effect.fail(toolError(outcome.message ?? "The nested workflow failed."))
        }
        return outcome.value
      }),
  })

  const usage = SandboxTool.make({
    description: "Output tokens this workflow's agents have spent, or what is left of the budget.",
    input: Schema.Struct({ field: Schema.Literals(["spent", "remaining"]) }),
    output: Schema.Number,
    run: (input) =>
      Effect.sync(() =>
        input.field === "spent"
          ? tokens
          : options.budget === undefined
            ? UNBOUNDED
            : Math.max(0, options.budget - tokens),
      ),
  })

  const runtime = CodeMode.make({
    tools: { workflow: { agent, note, nested, usage } },
    ...(options.timeoutMs === undefined ? {} : { limits: { timeoutMs: options.timeoutMs } }),
  })
  const source = Prelude.build({
    code: options.code,
    args: options.args,
    ...(options.budget === undefined ? {} : { budget: options.budget }),
  })

  const signal = options.abort
  const cancelled = (): CodeMode.Result => ({
    ok: false,
    error: { kind: "ExecutionFailure", message: "The workflow was cancelled." },
    toolCalls: [],
  })
  const stopped = Effect.callback<void>((resume) => {
    if (!signal || signal.aborted) return resume(Effect.void)
    const handler = () => resume(Effect.void)
    signal.addEventListener("abort", handler, { once: true })
    return Effect.sync(() => signal.removeEventListener("abort", handler))
  })
  const result = signal
    ? yield* Effect.raceFirst(runtime.execute(source), stopped.pipe(Effect.map(cancelled)))
    : yield* runtime.execute(source)

  const message = result.ok
    ? fatal.length > 0
      ? "The script used the workflow API incorrectly, so its result cannot be trusted."
      : undefined
    : reline(
        [result.error.message, ...(result.error.suggestions ?? []).filter((hint) => !result.error.message.includes(hint))]
          .join("\n")
          .trim(),
      )
  const ok = result.ok && fatal.length === 0
  yield* journal.close({
    ok,
    agents: started,
    replayed,
    failed,
    tokens,
    ...(message ? { message } : {}),
  })

  return {
    run: journal.id,
    dir: journal.dir,
    ok,
    value: result.ok ? result.value : undefined,
    ...(message ? { message } : {}),
    agents: started,
    replayed,
    failed,
    tokens,
    fatal,
    problems,
    logs: result.logs ?? [],
    notes,
  } satisfies Outcome
})

export * as Engine from "./engine"
