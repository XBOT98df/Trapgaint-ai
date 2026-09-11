import path from "path"
import { Effect, Schema } from "effect"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import * as Tool from "./tool"
import DESCRIPTION from "./workflow.txt"
import { TaskTool } from "./task"
import { TaskUsage } from "./task-usage"
import { Config } from "@/config/config"
import { Session } from "@/session/session"
import { SessionID } from "@/session/schema"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { InstanceState } from "@/effect/instance-state"
import { Engine } from "@/workflow/engine"
import { Journal } from "@/workflow/journal"
import { Meta } from "@/workflow/meta"
import { Prelude } from "@/workflow/prelude"

const id = "workflow"

/** The subagent an `agent()` call runs as when it does not name a type. */
const DEFAULT_AGENT = "general"

/** Where a saved workflow is looked up, under each config directory. */
const FOLDERS = ["workflow", "workflows"] as const
const EXTENSIONS = [".ts", ".js"] as const

/** A saved workflow is addressed by name, and a name is not a path. */
const SAVED = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

/** How many failed agents the result names before it stops listing them. */
const MAX_PROBLEMS = 5

/** How many `log()` lines the live progress display keeps. The output keeps all of them. */
const MAX_LOGS = 50


const ParameterFields = {
  script: Schema.optional(Schema.String).annotate({
    description:
      "The workflow script, inline. Must open with a pure-literal `export const meta = { name, description }` block. Plain JavaScript, not TypeScript.",
  }),
  script_path: Schema.optional(Schema.String).annotate({
    description:
      "Path to a script file to run instead of `script`, relative to the project directory or absolute. Takes precedence over `script` and `name`. Every run also writes its own script to its run directory, so this is how an edited script is re-run.",
  }),
  name: Schema.optional(Schema.String).annotate({
    description: `Name of a saved workflow, resolved as ${FOLDERS[0]}/<name>.ts under the project's and the user's config directories, nearest first.`,
  }),
  args: Schema.optional(Schema.Any).annotate({
    description:
      "Value the script reads as `args`, passed through verbatim. Pass real JSON: an array as an array, not as a JSON-encoded string.",
  }),
  resume_from_run_id: Schema.optional(Schema.String).annotate({
    description:
      "Run id of an earlier run to resume. Agent calls whose request is unchanged replay their recorded result; the first changed or new call, and everything after it, runs live. With no script given, the earlier run's own script is used.",
  }),
  token_budget: Schema.optional(Schema.Number).annotate({
    description:
      "Ceiling on the tokens this run's agents may spend. The script reads it as `budget.total`, and `agent()` is refused once it is reached. Omit for no ceiling.",
  }),
  timeout_ms: Schema.optional(Schema.Number).annotate({
    description: "Wall-clock ceiling for the whole script. Omit for the interpreter's own default.",
  }),
}

export const Parameters = Schema.Struct(ParameterFields)

type AgentEntry = {
  label: string
  phase?: string
  state: "running" | "done" | "failed" | "cached"
}

type Metadata = {
  name: string
  run?: string
  phase?: string
  agents: AgentEntry[]
  logs: string[]
  error?: boolean
}

/**
 * What the subagent actually reported, unwrapped from the envelope the task tool
 * renders. A workflow's caller is a script rather than a model, so the surrounding
 * `<task …>` markup would just be noise inside the value it computes with.
 */
const REPORTED = /<task_result>\n?([\s\S]*?)\n?<\/task_result>/

function reported(output: string) {
  return (REPORTED.exec(output)?.[1] ?? output).trim()
}

function describe(error: unknown) {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  return JSON.stringify(error) ?? String(error)
}

function parsed(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false }
  }
}

/** One block, so a long fan-out reads as a list rather than a wall. */
function section(tag: string, lines: ReadonlyArray<string>) {
  if (lines.length === 0) return []
  return [`<${tag}>`, ...lines, `</${tag}>`]
}

/** Numbers and names the description quotes, so prose and behaviour cannot drift apart. */
const LIMITS = [
  `Everything a script may use is already in scope: ${Prelude.API}. There are no imports, no filesystem, and no Date.now(), new Date() or Math.random() -- they would break resume.`,
  `At most ${Engine.CONCURRENCY} agents run at once; a wider fan-out queues and still completes. One parallel()/pipeline() call takes at most ${Prelude.MAX_ITEMS} items, and one run spawns at most ${Engine.AGENT_LIMIT} agents.`,
].join("\n")

const MISSING_SOURCE = [
  "workflow() needs something to run: `script` for an inline script, `script_path` for one on disk,",
  "`name` for a saved one, or `resume_from_run_id` alone to re-run the script that run recorded.",
].join(" ")

/** How to carry on from a finished run, which is the same advice whether it worked or not. */
const NEXT = (run: string) =>
  [
    `To resume, pass resume_from_run_id="${run}": every agent call whose request is unchanged replays instantly,`,
    "so an edited script only re-runs what actually changed. The script above is the exact source this run used --",
    "edit it and pass it back as script_path.",
  ].join(" ")

/** An attribute value, with the one character that would break the envelope removed. */
function attribute(value: string) {
  return value.replaceAll('"', "'")
}

function sessionOf(metadata: unknown) {
  if (typeof metadata !== "object" || metadata === null) return undefined
  const value = (metadata as { sessionId?: unknown }).sessionId
  return typeof value === "string" ? value : undefined
}

export const WorkflowTool = Tool.define(
  id,
  Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const config = yield* Config.Service
    const sessions = yield* Session.Service
    const flags = yield* RuntimeFlags.Service
    // The same tool the model would have called by hand, so a workflow's agents obey
    // every rule an ordinary `task` call does: depth limits, derived permissions, the
    // model and schema flags, and the child sessions that show up in `agent_list`.
    const task = yield* Tool.init(yield* TaskTool)

    /**
     * Options this deployment lets a script ask for. Rejected by name when disabled
     * rather than ignored, because a silently dropped `schema` would leave the script
     * parsing prose it expected to be data.
     */
    const allow: Engine.Allow = {
      schema: flags.experimentalSubagentSchema,
      model: flags.experimentalSubagentModel,
      effort: flags.experimentalSubagentModel,
    }

    /**
     * Finds a saved workflow by name, nearest config directory first, so a project's own
     * `workflow/review.ts` shadows the user's. A miss names what is actually saved:
     * the model guessed a name, and the list is the cheapest way to correct it.
     */
    const saved = Effect.fn("WorkflowTool.saved")(function* (name: string) {
      const dirs = (yield* config.directories()).toReversed()
      for (const dir of dirs) {
        for (const folder of FOLDERS) {
          for (const extension of EXTENSIONS) {
            const candidate = path.join(dir, folder, name + extension)
            if (yield* fs.isFile(candidate)) return candidate
          }
        }
      }
      const found = new Set<string>()
      for (const dir of dirs) {
        const matches = yield* fs
          .glob(`{${FOLDERS.join(",")}}/*{${EXTENSIONS.join(",")}}`, { cwd: dir })
          .pipe(Effect.orElseSucceed(() => [] as string[]))
        for (const match of matches) found.add(path.basename(match, path.extname(match)))
      }
      return yield* Effect.fail(
        new Error(
          [
            `No saved workflow named "${name}".`,
            found.size > 0
              ? `Saved here: ${[...found].toSorted().join(", ")}.`
              : `Save one as ${FOLDERS[0]}/${name}.ts under a .trapgaint directory, or pass the script inline.`,
          ].join(" "),
        ),
      )
    })

    const read = Effect.fn("WorkflowTool.read")(function* (file: string) {
      const text = yield* fs.readFileStringSafe(file).pipe(Effect.orElseSucceed(() => undefined))
      if (text === undefined || text.trim() === "") {
        return yield* Effect.fail(new Error(`No workflow script to run at ${file}.`))
      }
      return { file, text }
    })

    const run = Effect.fn("WorkflowTool.run")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      const directory = yield* InstanceState.directory
      if (ctx.abort.aborted) {
        return {
          title: id,
          metadata: { name: id, agents: [], logs: [], error: true },
          output: "The workflow was cancelled.",
        } satisfies Tool.ExecuteResult<Metadata>
      }
      const named = params.name?.trim()
      const file = params.script_path?.trim()
      const inline = params.script?.trim() ? params.script : undefined
      const resumed = params.resume_from_run_id?.trim()
      if (named && !SAVED.test(named)) {
        return yield* Effect.fail(
          new Error(`"${named}" is not a saved workflow name. Pass a path as script_path, or the script itself as script.`),
        )
      }

      // Restored before anything runs, so a bad run id fails the call instead of
      // starting a fresh run that silently replays nothing.
      const resume = resumed
        ? yield* Journal.restore(resumed).pipe(Effect.provideService(FSUtil.Service, fs))
        : undefined

      const source = file
        ? yield* read(path.resolve(directory, file))
        : named
          ? yield* read(yield* saved(named))
          : inline
            ? { file: undefined, text: inline }
            : resume?.script
              ? { file: undefined, text: resume.script }
              : undefined
      if (!source) return yield* Effect.fail(new Error(MISSING_SOURCE))

      const script = Meta.parse(source.text)
      if (!script.ok) return yield* Effect.fail(new Error(script.message))
      const meta = script.meta

      // One prompt for the whole run, naming the workflow the statically-read `meta`
      // block declares -- the agents it spawns are this call, not separate asks.
      yield* ctx.ask({
        permission: id,
        patterns: [meta.name],
        always: ["*"],
        metadata: {
          name: meta.name,
          description: meta.description,
          ...(meta.phases ? { phases: meta.phases.map((entry) => entry.title) } : {}),
          ...(source.file ? { script_path: source.file } : {}),
          ...(resume ? { resumed_from: resume.id } : {}),
        },
      })

      const agents: AgentEntry[] = []
      const logs: string[] = []
      let current: string | undefined
      let identifier: string | undefined

      const publish = () =>
        ctx.metadata({
          title: meta.name,
          metadata: {
            name: meta.name,
            ...(identifier ? { run: identifier } : {}),
            ...(current ? { phase: current } : {}),
            agents: agents.map((entry) => ({ ...entry })),
            logs: [...logs],
          },
        })

      /**
       * Folds one engine event into the live display. `base` offsets a nested run's agent
       * indexes past the ones already on screen, and `prefix` marks its phases as belonging
       * to the child, so a nested workflow reads as a group rather than as interleaving.
       */
      const track = (event: Engine.Event, into: { base: number; prefix?: string }) =>
        Effect.suspend(() => {
          const labelled = (text: string) => (into.prefix ? `${into.prefix}: ${text}` : text)
          if (event.type === "phase") current = labelled(event.title)
          if (event.type === "log" && logs.length < MAX_LOGS) logs.push(labelled(event.text))
          if (event.type === "agent") {
            agents[into.base + event.index] = {
              label: event.label,
              ...(event.phase ? { phase: labelled(event.phase) } : {}),
              state: event.state,
            }
          }
          return publish()
        })

      yield* publish()

      // Tokens this call has spent across every agent, nested runs included, so a nested
      // run can be given what is left of the ceiling rather than the whole of it again.
      let spent = 0

      const spawn: Engine.Spawn = (request, index) =>
        Effect.gen(function* () {
          const child: Tool.Context = {
            ...ctx,
            callID: `${ctx.callID ?? id}/${index + 1}`,
            // The script is the caller here. It has already been approved as a whole, and
            // the task tool's own ask is about a model choosing to spawn one agent.
            extra: { ...(ctx.extra ?? {}), bypassAgentCheck: true },
            // Subagents publish their own progress; letting one through would replace the
            // whole run's display with whichever agent reported last.
            metadata: () => Effect.void,
          }
          const result = yield* task.execute(
            {
              description: request.label,
              prompt: request.prompt,
              subagent_type: request.agentType ?? DEFAULT_AGENT,
              ...(request.model ? { model: request.model } : {}),
              ...(request.effort ? { variant: request.effort } : {}),
              ...(request.schema ? { schema: request.schema as Record<string, unknown> } : {}),
            },
            child,
          )
          const session = sessionOf(result.metadata)
          const counted = session ? yield* TaskUsage.collectUsage(sessions, SessionID.make(session)) : undefined
          const tokens = counted?.tokens ?? 0
          spent += tokens
          const text = reported(result.output)
          if (!request.schema) return { ok: true, value: text, tokens }
          // A schema call that comes back as prose means the answer was cut off rather than
          // ignored -- the subagent could only reply through the structured-output tool.
          const value = parsed(text)
          if (!value.ok) {
            return {
              ok: false,
              value: null,
              tokens,
              message: "its structured result was not valid JSON, so the answer was probably truncated",
            }
          }
          return { ok: true, value: value.value, tokens }
        }).pipe(
          Effect.catchDefect((defect) =>
            Effect.succeed({ ok: false, value: null, message: describe(defect) } satisfies Engine.Spawned),
          ),
        )

      const budget = params.token_budget
      const timeoutMs = params.timeout_ms

      /**
       * `workflow(name, args)` from inside a script. It shares this call's spawn function, so
       * every agent it runs is counted, displayed, and billed against the same ceiling; only
       * the journal is its own. Nesting stops here because no `nested` is passed down.
       */
      const nested = (input: { readonly name?: string; readonly scriptPath?: string; readonly args: unknown }) =>
        Effect.gen(function* () {
          const inner = input.scriptPath
            ? yield* read(path.resolve(directory, input.scriptPath))
            : yield* read(yield* saved(input.name ?? ""))
          const parsedInner = Meta.parse(inner.text)
          if (!parsedInner.ok) return { ok: false, value: null, message: parsedInner.message }
          const base = agents.length
          const outcome = yield* Engine.run({
            script: inner.text,
            code: parsedInner.code,
            meta: parsedInner.meta,
            spawn,
            args: input.args,
            allow,
            abort: ctx.abort,
            ...(budget === undefined ? {} : { budget: Math.max(1, budget - spent) }),
            ...(timeoutMs === undefined ? {} : { timeoutMs }),
            onEvent: (event) => track(event, { base, prefix: `▸ ${parsedInner.meta.name}` }),
          }).pipe(Effect.provideService(FSUtil.Service, fs))
          return {
            ok: outcome.ok,
            value: outcome.value,
            tokens: outcome.tokens,
            ...(outcome.message ? { message: outcome.message } : {}),
          }
        }).pipe(
          Effect.catch((error) =>
            Effect.succeed({ ok: false, value: null, message: describe(error) } satisfies Engine.Spawned),
          ),
          Effect.catchDefect((defect) =>
            Effect.succeed({ ok: false, value: null, message: describe(defect) } satisfies Engine.Spawned),
          ),
        )

      const outcome = yield* Engine.run({
        script: source.text,
        code: script.code,
        meta,
        spawn,
        nested,
        args: params.args,
        allow,
        abort: ctx.abort,
        ...(budget === undefined ? {} : { budget }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        ...(resume ? { resume } : {}),
        onEvent: (event) => track(event, { base: 0 }),
      }).pipe(
        Effect.provideService(FSUtil.Service, fs),
        Effect.mapError((error) => new Error(`This workflow run could not be recorded: ${describe(error)}`)),
      )
      identifier = outcome.run
      yield* publish()

      const rendered =
        typeof outcome.value === "string" ? outcome.value : (JSON.stringify(outcome.value, null, 2) ?? "")
      const counts = [
        `agents="${outcome.agents}"`,
        ...(outcome.replayed > 0 ? [`replayed="${outcome.replayed}"`] : []),
        ...(outcome.failed > 0 ? [`failed="${outcome.failed}"`] : []),
        ...(outcome.tokens > 0 ? [`tokens="${outcome.tokens}"`] : []),
      ]
      const body = [
        `<workflow name="${attribute(meta.name)}" run="${outcome.run}" ${counts.join(" ")}>`,
        ...section(
          "progress",
          outcome.notes.map((note) => (note.kind === "phase" ? `# ${note.text}` : note.text)),
        ),
        ...section("logs", outcome.logs),
        ...section("problems", [...outcome.fatal, ...outcome.problems.slice(0, MAX_PROBLEMS)]),
        ...(outcome.ok ? ["<result>", rendered, "</result>"] : []),
        `<script>${path.join(outcome.dir, Journal.SCRIPT)}</script>`,
        `<next>${NEXT(outcome.run)}</next>`,
        "</workflow>",
      ].join("\n")

      if (!outcome.ok) {
        return yield* Effect.fail(new Error([outcome.message ?? "The workflow failed.", body].join("\n")))
      }
      return {
        title: meta.name,
        metadata: {
          name: meta.name,
          run: outcome.run,
          ...(current ? { phase: current } : {}),
          agents,
          logs,
        },
        output: body,
      } satisfies Tool.ExecuteResult<Metadata>
    })

    const init: Tool.DefWithoutID<typeof Parameters, Metadata> = {
      description: [DESCRIPTION.trim(), LIMITS].join("\n\n"),
      parameters: Parameters,
      execute: (params, ctx) => run(params, ctx).pipe(Effect.orDie),
    }
    return init
  }),
)
