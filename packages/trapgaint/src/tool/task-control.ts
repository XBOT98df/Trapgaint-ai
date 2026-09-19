import { Effect, Option, Schema } from "effect"
import { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { BackgroundJob } from "@/background/job"
import { Session } from "@/session/session"
import { SessionID } from "@/session/schema"
import type { TaskPromptOps } from "./task"
import { TaskUsage } from "./task-usage"
import DESCRIPTION_LIST from "./agent-list.txt"
import DESCRIPTION_OUTPUT from "./task-output.txt"
import DESCRIPTION_STOP from "./task-stop.txt"
import * as Tool from "./tool"

const MAX_WAIT_SECONDS = 600
const DEFAULT_WAIT_SECONDS = 60

export const ListParameters = Schema.Struct({
  status: Schema.optional(Schema.Literals(["all", "running", "finished"])).annotate({
    description: 'Which tasks to list. Defaults to "all".',
  }),
})

type ListMetadata = {
  count: number
  running: number
}

export const OutputParameters = Schema.Struct({
  task_id: Schema.String.annotate({
    description: "The task id the task tool reported when it launched the subagent.",
  }),
  wait: Schema.optional(Schema.Boolean).annotate({
    description: "Block until the task finishes instead of returning its progress so far. Defaults to false.",
  }),
  timeout: Schema.optional(Schema.Number).annotate({
    description: `How long to wait, in seconds, when wait is true. Defaults to ${DEFAULT_WAIT_SECONDS}, capped at ${MAX_WAIT_SECONDS}.`,
  }),
})

type OutputMetadata = {
  task_id: string
  status: string
  timedOut?: boolean
  waited?: number
  tokens?: number
  tool_uses?: number
}

export const StopParameters = Schema.Struct({
  task_id: Schema.String.annotate({
    description: "The task id the task tool reported when it launched the subagent.",
  }),
  reason: Schema.optional(Schema.String).annotate({
    description: "Why the task is being stopped, in a few words. Recorded for the user.",
  }),
})

type StopMetadata = {
  task_id: string
  status: string
  reason?: string
}

/** Shared with `task`, so a row here and a task's own usage line never disagree. */
const duration = TaskUsage.duration

export const AgentListTool = Tool.define<typeof ListParameters, ListMetadata, Session.Service | BackgroundJob.Service>(
  "agent_list",
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const background = yield* BackgroundJob.Service

    return {
      description: DESCRIPTION_LIST,
      parameters: ListParameters,
      execute: (params: Schema.Schema.Type<typeof ListParameters>, ctx: Tool.Context<ListMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({ permission: "agent_list", patterns: ["*"], always: ["*"], metadata: {} })

          const children = yield* sessions.children(ctx.sessionID)
          const now = Date.now()
          const rows = yield* Effect.forEach(children, (child) =>
            Effect.gen(function* () {
              const job = yield* background.get(child.id)
              // A child with no job record ran in the foreground and is long since
              // finished; the transcript is the record of it.
              const status = job?.status ?? "completed"
              const since = job?.completed_at ?? job?.started_at ?? child.time.created
              // What each child has spent so far, because the decision this list feeds
              // is usually whether to launch more of them.
              const counted = yield* TaskUsage.collectUsage(sessions, child.id)
              return {
                id: child.id,
                title: child.title,
                status,
                running: status === "running",
                // Which model a child ran on is the one thing a mixed-model fan-out
                // cannot reconstruct from the titles alone.
                model: child.model ? `${child.model.providerID}/${child.model.id}` : undefined,
                usage: counted && TaskUsage.summarizeUsage(counted),
                elapsed:
                  status === "running"
                    ? duration(now - (job?.started_at ?? child.time.created))
                    : job?.completed_at && job.started_at
                      ? duration(job.completed_at - job.started_at)
                      : undefined,
                since,
              }
            }),
          )

          const wanted =
            params.status === "running"
              ? rows.filter((row) => row.running)
              : params.status === "finished"
                ? rows.filter((row) => !row.running)
                : rows
          const ordered = wanted.toSorted((a, b) => b.since - a.since)
          const running = rows.filter((row) => row.running).length

          if (ordered.length === 0) {
            return {
              title: "No subagents",
              metadata: { count: 0, running },
              output:
                params.status === "running"
                  ? "No subagents are running."
                  : "This session has not launched any subagents.",
            }
          }

          const lines = ordered.map((row) => {
            const state = row.elapsed ? `${row.status} ${row.elapsed}` : row.status
            return [
              `- ${row.id} [${state}]`,
              row.model ? ` ${row.model}` : "",
              row.usage ? ` (${row.usage})` : "",
              ` ${row.title}`,
            ].join("")
          })
          lines.push("")
          lines.push(
            "Read one with task_output({ task_id }), continue one with task({ task_id, ... }), stop one with task_stop({ task_id }).",
          )

          return {
            title: `${ordered.length} subagent${ordered.length === 1 ? "" : "s"}`,
            metadata: { count: ordered.length, running },
            output: lines.join("\n"),
          }
        }),
    }
  }),
)

/** Both control tools refuse to reach outside the caller's own subtree: a task id is
 *  guessable, and a subagent should not be able to read or kill its siblings. */
const owned = Effect.fnUntraced(function* (sessions: Session.Interface, caller: string, target: string) {
  const session = yield* sessions.get(SessionID.make(target)).pipe(Effect.catchCause(() => Effect.succeed(undefined)))
  if (!session) throw new Error(`Unknown task id: ${target}`)
  let current = session
  while (current.parentID) {
    if (current.parentID === caller) return session
    const parent = yield* sessions.get(current.parentID).pipe(Effect.catchCause(() => Effect.succeed(undefined)))
    if (!parent) break
    current = parent
  }
  throw new Error(`Task ${target} was not launched by this session.`)
})

export const TaskOutputTool = Tool.define<
  typeof OutputParameters,
  OutputMetadata,
  Session.Service | BackgroundJob.Service
>(
  "task_output",
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const background = yield* BackgroundJob.Service

    return {
      description: DESCRIPTION_OUTPUT,
      parameters: OutputParameters,
      execute: (params: Schema.Schema.Type<typeof OutputParameters>, ctx: Tool.Context<OutputMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "task_output",
            patterns: [params.task_id, "*"],
            always: ["*"],
            metadata: { task_id: params.task_id },
          })

          const session = yield* owned(sessions, ctx.sessionID, params.task_id)
          const seconds = Math.min(Math.max(1, Math.round(params.timeout ?? DEFAULT_WAIT_SECONDS)), MAX_WAIT_SECONDS)

          let info = yield* background.get(params.task_id)
          let timedOut = false
          let waited: number | undefined
          if (params.wait === true && info?.status === "running") {
            const start = Date.now()
            const result = yield* background.wait({ id: params.task_id, timeout: seconds * 1000 })
            waited = Math.round((Date.now() - start) / 1000)
            timedOut = result.timedOut
            info = result.info ?? info
          }

          // Counted after any wait, so a task that finished while this call was blocked
          // reports what it actually spent rather than where it had got to.
          const counted = yield* TaskUsage.collectUsage(sessions, SessionID.make(params.task_id))
          const usageLine = TaskUsage.renderUsage({
            ...counted,
            ...(info ? { duration_ms: (info.completed_at ?? Date.now()) - info.started_at } : {}),
          })
          const resume =
            info?.status === "running"
              ? "It is still working. You will be notified when it finishes -- do not poll this tool in a loop."
              : `Continue this same subagent with task({ task_id: "${params.task_id}", ... }) instead of briefing a new one.`

          if (!info) {
            // The job registry is process-local and drops finished work; the session
            // itself still holds what the subagent actually said.
            const last = yield* sessions
              .findMessage(
                SessionID.make(params.task_id),
                (msg) =>
                  msg.info.role === "assistant" &&
                  (msg.parts.some((part) => part.type === "text") || msg.info.structured !== undefined),
              )
              .pipe(Effect.catchCause(() => Effect.succeed(Option.none<SessionV1.WithParts>())))
            const found = Option.getOrUndefined(last)
            // A child that answered through a schema has no text part to read: a required
            // tool choice ends its turn on the tool call, so the object it returned is
            // the whole report.
            const text =
              found?.info.role === "assistant" && found.info.structured !== undefined
                ? JSON.stringify(found.info.structured, null, 2)
                : found?.parts.findLast((part): part is SessionV1.TextPart => part.type === "text")?.text.trim()
            return {
              title: session.title,
              metadata: { task_id: params.task_id, status: "completed", ...counted },
              output: [
                text
                  ? `Task ${params.task_id} is no longer running. Its last report:\n\n${text}`
                  : `Task ${params.task_id} is no longer running and reported nothing.`,
                ...(usageLine ? ["", usageLine] : []),
                "",
                resume,
              ].join("\n"),
            }
          }

          const header =
            info.status === "running"
              ? timedOut
                ? `Task ${params.task_id} is still running after ${duration(seconds * 1000)}.`
                : `Task ${params.task_id} is still running (${duration(Date.now() - info.started_at)} so far).`
              : `Task ${params.task_id} ${info.status}.`
          const body =
            info.status === "error"
              ? (info.error ?? "No error text was recorded.")
              : (info.output ??
                (info.status === "running" ? "It has not reported anything yet." : "It reported nothing."))

          return {
            title: info.title ?? session.title,
            metadata: { task_id: params.task_id, status: info.status, timedOut, waited, ...counted },
            output: [header, "", body, ...(usageLine ? ["", usageLine] : []), "", resume].join("\n"),
          }
        }),
    }
  }),
)

export const TaskStopTool = Tool.define<typeof StopParameters, StopMetadata, Session.Service | BackgroundJob.Service>(
  "task_stop",
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const background = yield* BackgroundJob.Service

    return {
      description: DESCRIPTION_STOP,
      parameters: StopParameters,
      execute: (params: Schema.Schema.Type<typeof StopParameters>, ctx: Tool.Context<StopMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "task_stop",
            patterns: [params.task_id, "*"],
            always: ["*"],
            metadata: { task_id: params.task_id, reason: params.reason },
          })

          const session = yield* owned(sessions, ctx.sessionID, params.task_id)
          const before = yield* background.get(params.task_id)
          if (!before || before.status !== "running") {
            return {
              title: session.title,
              metadata: { task_id: params.task_id, status: before?.status ?? "completed", reason: params.reason },
              output: `Task ${params.task_id} was not running, so nothing was stopped.`,
            }
          }

          // The prompt has to be cancelled as well as the job: the job scope owns the
          // fiber, the prompt owns the model request it is blocked on.
          const ops = ctx.extra?.["promptOps"] as TaskPromptOps | undefined
          if (ops) yield* ops.cancel(SessionID.make(params.task_id)).pipe(Effect.ignore)
          const after = yield* background.cancel(params.task_id)

          return {
            title: session.title,
            metadata: { task_id: params.task_id, status: after?.status ?? "cancelled", reason: params.reason },
            output: [
              `Stopped task ${params.task_id} after ${duration(Date.now() - before.started_at)}${params.reason ? ` — ${params.reason}` : ""}.`,
              "Anything it already wrote to disk is still there.",
              after?.output?.trim() ? `\nWhat it had reported:\n\n${after.output.trim()}` : undefined,
              `\nIts session is intact: pick the work back up with task({ task_id: "${params.task_id}", ... }) rather than starting over.`,
            ]
              .filter(Boolean)
              .join("\n"),
          }
        }),
    }
  }),
)
