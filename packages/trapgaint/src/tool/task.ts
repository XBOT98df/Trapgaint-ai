import * as Tool from "./tool"
import DESCRIPTION from "./task.txt"
import { ToolJsonSchema } from "./json-schema"
import { TaskUsage } from "./task-usage"
import { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { BackgroundJob } from "@/background/job"
import { Session } from "@/session/session"
import { SessionID, MessageID } from "../session/schema"
import { MessageV2 } from "../session/message-v2"
import { Agent } from "../agent/agent"
import { Provider } from "@/provider/provider"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { deriveSubagentSessionPermission } from "../agent/subagent-permissions"
import type { SessionPrompt } from "../session/prompt"
import { Config } from "@/config/config"
import { Effect, Exit, Option, Ref, Schema, Scope } from "effect"
import { EffectBridge } from "@/effect/bridge"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Database } from "@trapgaint-ai/core/database/database"

export interface TaskPromptOps {
  cancel(sessionID: SessionID): Effect.Effect<void>
  resolvePromptParts(template: string): Effect.Effect<SessionPrompt.PromptInput["parts"]>
  prompt(input: SessionPrompt.PromptInput): Effect.Effect<SessionV1.WithParts>
}

const id = "task"
/**
 * The one `subagent_type` that is not a configured agent. A fork is this same
 * assistant, with this same conversation already in its context, working the
 * problem in a session of its own — so the parent keeps its context window
 * while the fork spends one on a subproblem that needed the whole story.
 */
const FORK_TYPE = "fork"
const FORK_DESCRIPTION = [
  `Forking: subagent_type="${FORK_TYPE}" starts a copy of yourself that already has this conversation in its context,`,
  "instead of a fresh agent that has to be briefed. It inherits your agent, model, and tools.",
  "Use it when the work needs everything you already know and briefing a fresh subagent would mean restating the session;",
  "use a purpose-built agent type whenever one fits, since a fork carries the whole transcript's cost.",
  "A fork cannot see anything you did after launching it, so give it a prompt that says what to do and what to report back.",
].join(" ")
const BACKGROUND_DESCRIPTION = [
  "Background mode: background=true launches the subagent asynchronously and returns immediately.",
  "Foreground is the default -- use it when your very next step depends on the answer and nothing else useful could happen while you wait.",
  "Use background when the work is independent of what you do next, or long enough that the user would rather you kept going:",
  "a wide survey, a long build or test run, research you will fold in later.",
  "You are notified automatically when it finishes -- whether it completes, fails, or is stopped -- with its result, how long it took, and what it spent.",
  "So do not sleep, do not poll, do not read its output while it works, and never write the notification yourself or guess at what it will say.",
  "Pull a result early with task_output({ task_id }), see what is still open with agent_list, stop one with task_stop({ task_id }).",
].join(" ")
const MODEL_DESCRIPTION = [
  `Per-agent model: model="provider/model" runs this subagent on that model instead of the one you are on.`,
  "Every configured provider is fair game, including ones the user added themselves, and a bare model id resolves when only one of them offers it.",
  "Omit it to inherit — the agent's own configured model when it has one, otherwise yours — which is the right choice most of the time.",
  "Set it when the work itself argues for a different model: a cheap fast one for a wide mechanical sweep, a stronger one for the reasoning-heavy piece,",
  "or several models on the same question when you want independent answers to compare.",
  "variant picks the reasoning effort on whichever model ends up running (only values that model declares); omit it to inherit yours.",
].join(" ")
/**
 * Why this is worth a paragraph of description: the failure mode it prevents is a
 * parent writing a parser for prose. A subagent asked for a shape is required to
 * answer through it, so the result is data the caller can index straight away --
 * which is what makes a wide fan-out summarisable without re-reading every report.
 */
const SCHEMA_DESCRIPTION = [
  "Structured results: schema takes a JSON Schema and the subagent must answer through it, so you get an object back instead of prose.",
  "Use it when you will do something with the answer rather than read it -- comparing several subagents' findings, filling a table, deciding what to fan out next.",
  "Keep the schema small and flat; a required tool call is a constraint on the subagent, and an elaborate shape is the usual reason one fails to produce anything.",
  "Omit it whenever you actually want the write-up, including anything the user will read.",
].join(" ")
/**
 * The three rules a background launch has to restate, because the model reads this
 * result and then keeps working: the notification is pushed, so polling only spends
 * turns; the child's transcript is not the parent's context, so peeking at it
 * mid-flight buys nothing it will not be handed anyway; and a task that has not
 * landed has no result, so inventing one is the failure that actually costs the user.
 */
const BACKGROUND_RULES = [
  "DO NOT sleep, poll for progress, ask the task for status, or read its output while it runs -- the result arrives on its own.",
  "DO NOT duplicate its work: stay off the files and topics it was given, and never re-run a search you delegated to it.",
  "DO NOT predict or fabricate what it will report. Until the notification arrives you have its status and nothing else -- say that, and never write the notification yourself.",
]
const BACKGROUND_STARTED = [
  "The task is working in the background. You will be notified automatically when it finishes, whether it completes, fails, or is stopped.",
  ...BACKGROUND_RULES,
  "Work on something that does not overlap it, or tell the user in one line what you launched and end your response.",
].join("\n")
const BACKGROUND_UPDATED = [
  "Additional context sent to the running background task.",
  "It is still working. You will be notified automatically when it finishes, whether it completes, fails, or is stopped.",
  ...BACKGROUND_RULES,
  "Work on something that does not overlap it, or tell the user in one line what you sent and end your response.",
].join("\n")

const BaseParameterFields = {
  description: Schema.String.annotate({ description: "A short (3-5 words) description of the task" }),
  prompt: Schema.String.annotate({ description: "The task for the agent to perform" }),
  subagent_type: Schema.String.annotate({ description: "The type of specialized agent to use for this task" }),
  task_id: Schema.optional(Schema.String).annotate({
    description:
      "This should only be set if you mean to resume a previous task (you can pass a prior task_id and the task will continue the same subagent session as before instead of creating a fresh one)",
  }),
  command: Schema.optional(Schema.String).annotate({ description: "The command that triggered this task" }),
}

/**
 * A model is a per-call argument rather than a per-agent one because fan-out is where
 * the choice matters: the same `explore` agent is worth running on a cheap model for a
 * wide sweep and on an expensive one for the part that needs judgement. Both fields are
 * free-form strings, not an enum of known model names — the point is that a provider the
 * user added in their own config behaves exactly like a built-in one.
 */
const ModelParameterFields = {
  model: Schema.optional(Schema.String).annotate({
    description:
      "Model override for this subagent, as \"provider/model\" (a bare model id also works when only one configured provider offers it). Takes precedence over the agent's own configured model. Omit to inherit the agent's model, or failing that yours.",
  }),
  variant: Schema.optional(Schema.String).annotate({
    description:
      "Reasoning-effort variant for the model this subagent runs on, for example low, medium, high, or xhigh where the model offers them. Omit to inherit. Only values the model declares are accepted.",
  }),
}

const BackgroundParameterFields = {
  background: Schema.optional(Schema.Boolean).annotate({
    description:
      "Run the agent in the background. You will be notified when it completes, fails, or is stopped. DO NOT sleep, poll, read its output, or otherwise check on its progress while it runs",
  }),
}

/**
 * A JSON Schema rather than a named format, because the useful case is a shape the
 * caller invents for one fan-out -- one row per file it surveyed, a verdict plus a
 * reason -- and no fixed enum of formats could cover that.
 */
const SchemaParameterFields = {
  schema: Schema.optional(Schema.Record(Schema.String, Schema.Any)).annotate({
    description:
      "JSON Schema the subagent's final answer must match. When set, the subagent is required to answer through it and the tool returns that object as JSON instead of prose. Omit it for an ordinary written report.",
  }),
}

export const Parameters = Schema.Struct({
  ...BaseParameterFields,
  ...ModelParameterFields,
  ...BackgroundParameterFields,
  ...SchemaParameterFields,
})

/** How many `provider/model` pairs an unknown-model error names before it stops. */
const MAX_MODEL_SUGGESTIONS = 12

/** How the notification's summary line names each way a task can end. */
const NOTIFICATION_VERB = {
  completed: "completed",
  error: "failed",
  cancelled: "stopped",
} as const

function renderOutput(input: {
  sessionID: SessionID
  state: "running" | "completed" | "error" | "cancelled"
  summary?: string
  usage?: TaskUsage.TaskUsage
  text: string
  next?: string
}) {
  const tag = input.state === "error" ? "task_error" : "task_result"
  const usageLine = input.usage && TaskUsage.renderUsage(input.usage)
  return [
    `<task id="${input.sessionID}" state="${input.state}">`,
    ...(input.summary ? [`<summary>${input.summary}</summary>`] : []),
    ...(usageLine ? [usageLine] : []),
    `<${tag}>`,
    input.text,
    `</${tag}>`,
    ...(input.next ? [`<next>${input.next}</next>`] : []),
    "</task>",
  ].join("\n")
}

/**
 * A stopped task usually has no recorded output -- the registry only writes one when a
 * run settles on its own -- so fall back to the last thing the subagent actually said.
 * A cancelled task that reported partial findings is still worth the parent's time.
 */
const lastReport = Effect.fnUntraced(function* (sessions: Session.Interface, sessionID: SessionID) {
  const found = yield* sessions
    .findMessage(sessionID, (msg) => msg.info.role === "assistant" && msg.parts.some((part) => part.type === "text"))
    .pipe(Effect.catchCause(() => Effect.succeed(Option.none<SessionV1.WithParts>())))
  return Option.getOrUndefined(found)
    ?.parts.findLast((part): part is SessionV1.TextPart => part.type === "text")
    ?.text.trim()
})

type ModelRef = { providerID: ProviderV2.ID; modelID: ModelV2.ID }

/**
 * Refusing an unknown model without naming the alternatives makes the model guess
 * again, so rank the configured pairs by how close they are to what it asked for and
 * hand back a bounded list. The parent's own provider breaks ties, because a caller
 * asking for a sibling model usually means one from the provider it is already on.
 */
function suggestModels(available: ModelRef[], requested: string, parent: ModelRef) {
  const needle = requested.toLowerCase()
  return available
    .map((item) => {
      const modelID = String(item.modelID).toLowerCase()
      return {
        label: `${item.providerID}/${item.modelID}`,
        score:
          (modelID === needle ? 4 : 0) +
          (modelID.includes(needle) || needle.includes(modelID) ? 2 : 0) +
          (item.providerID === parent.providerID ? 1 : 0),
      }
    })
    .toSorted((a, b) => b.score - a.score || a.label.localeCompare(b.label))
    .slice(0, MAX_MODEL_SUGGESTIONS)
    .map((item) => item.label)
}

export const TaskTool = Tool.define(
  id,
  Effect.gen(function* () {
    const agent = yield* Agent.Service
    const background = yield* BackgroundJob.Service
    const config = yield* Config.Service
    const sessions = yield* Session.Service
    const scope = yield* Scope.Scope
    const flags = yield* RuntimeFlags.Service
    const database = yield* Database.Service
    const provider = yield* Provider.Service

    /** Every `provider/model` the user actually has configured, built-ins and their own alike. */
    const available = Effect.fn("TaskTool.available")(function* () {
      const providers = yield* provider.list()
      return Object.values(providers).flatMap((item) =>
        Object.values(item.models).map((model): ModelRef => ({ providerID: item.id, modelID: model.id })),
      )
    })

    /**
     * Resolution is deliberately provider-agnostic: `provider/model` is looked up as
     * written, and a bare id is searched across every configured provider. Nothing
     * branches on which provider or model it turns out to be, so a config-added custom
     * provider fans out exactly like a built-in one.
     */
    const resolveModel = Effect.fn("TaskTool.resolveModel")(function* (requested: string, parent: ModelRef) {
      if (requested.includes("/")) {
        const parsed = Provider.parseModel(requested)
        const found = yield* provider
          .getModel(parsed.providerID, parsed.modelID)
          .pipe(Effect.catchIf(Provider.ModelNotFoundError.isInstance, () => Effect.succeed(undefined)))
        if (found) return found
      }

      // Either a bare id, or a slug that was never `provider/model` in the first place:
      // `some-vendor/house-model-v3` is one model id on `openrouter`, not a provider and
      // a model, and a model that drops the provider prefix should still land.
      const providers = Object.values(yield* provider.list())
      const owners = providers.filter((item) => item.models[requested] !== undefined)
      const owner = owners.find((item) => item.id === parent.providerID) ?? owners[0]
      if (owners.length > 1 && owner?.id !== parent.providerID) {
        return yield* Effect.fail(
          new Error(
            `Ambiguous model "${requested}": ${owners.map((item) => `${item.id}/${requested}`).join(", ")} all offer it. Pass one of those as "provider/model".`,
          ),
        )
      }
      if (owner) return owner.models[requested]

      const suggestions = suggestModels(yield* available(), requested, parent)
      return yield* Effect.fail(
        new Error(
          [
            `Unknown model "${requested}" for the task tool.`,
            `Pass it as "provider/model".`,
            suggestions.length ? `Available models include: ${suggestions.join(", ")}.` : undefined,
          ]
            .filter(Boolean)
            .join(" "),
        ),
      )
    })

    /**
     * A variant is only meaningful on a model that declares it, and the caller picked
     * this one on purpose, so say what the model does offer rather than sending an
     * effort the provider will reject. A model that cannot be resolved at all — an
     * unlisted id behind a custom gateway — gets the variant passed through untouched,
     * the same tolerance `session/prompt.ts` already applies.
     */
    const checkVariant = Effect.fn("TaskTool.checkVariant")(function* (target: ModelRef, requested: string) {
      const found = yield* provider
        .getModel(target.providerID, target.modelID)
        .pipe(Effect.catchIf(Provider.ModelNotFoundError.isInstance, () => Effect.succeed(undefined)))
      const variants = found?.variants
      if (!variants || variants[requested]) return
      const names = Object.keys(variants)
      yield* Effect.fail(
        new Error(
          names.length
            ? `Model ${target.providerID}/${target.modelID} has no "${requested}" variant. Available variants: ${names.join(", ")}.`
            : `Model ${target.providerID}/${target.modelID} does not take a reasoning variant. Omit variant.`,
        ),
      )
    })

    const run = Effect.fn("TaskTool.execute")(function* (
      params: Schema.Schema.Type<typeof Parameters>,
      ctx: Tool.Context,
    ) {
      const cfg = yield* config.get()
      const runInBackground = params.background === true
      if (runInBackground && !flags.experimentalBackgroundSubagents) {
        return yield* Effect.fail(
          new Error("Background subagents require TRAPGAINT_EXPERIMENTAL_BACKGROUND_SUBAGENTS=true"),
        )
      }
      const configured = yield* agent.get(params.subagent_type)
      // A configured agent literally named "fork" still wins, so enabling the
      // experiment cannot take a name someone already used.
      const forking = flags.experimentalForkSubagents && params.subagent_type === FORK_TYPE && !configured
      const parent = yield* sessions.get(ctx.sessionID)
      let current = parent
      let depth = 0
      while (current.parentID) {
        depth++
        current = yield* sessions.get(current.parentID)
      }
      if (depth >= (cfg.subagent_depth ?? 1)) {
        return yield* Effect.fail(
          new Error(
            `Subagent depth limit reached (${cfg.subagent_depth ?? 1}). Increase "subagent_depth" to allow nested subagents.`,
          ),
        )
      }

      if (!ctx.extra?.bypassAgentCheck) {
        yield* ctx.ask({
          permission: id,
          patterns: [params.subagent_type],
          always: ["*"],
          metadata: {
            description: params.description,
            subagent_type: params.subagent_type,
          },
        })
      }

      // A fork runs as the agent that launched it, which is what makes it a copy
      // of the caller rather than a differently-briefed helper.
      const inherited = forking ? (parent.agent ?? ctx.agent) : params.subagent_type
      const next = forking ? yield* agent.get(inherited) : configured
      if (!next) {
        return yield* Effect.fail(new Error(`Unknown agent type: ${inherited} is not a valid agent type`))
      }

      const msg = yield* MessageV2.get({ sessionID: ctx.sessionID, messageID: ctx.messageID }).pipe(
        Effect.provideService(Database.Service, database),
        Effect.orDie,
      )
      if (msg.info.role !== "assistant") return yield* Effect.fail(new Error("Not an assistant message"))
      const variant = msg.info.variant
      const parentModel: ModelRef = { providerID: msg.info.providerID, modelID: msg.info.modelID }

      // Precedence, the same as Claude Code's: an explicit `model` on the call beats the
      // agent's configured model, which beats the model the caller is running on. Resolved
      // before any session exists so a typo fails the call instead of leaving a child
      // session behind that never ran.
      const requestedModel = flags.experimentalSubagentModel ? params.model?.trim() : undefined
      const requestedVariant = flags.experimentalSubagentModel ? params.variant?.trim() : undefined
      const override = requestedModel ? yield* resolveModel(requestedModel, parentModel) : undefined
      const model: ModelRef = override
        ? { providerID: override.providerID, modelID: override.id }
        : (next.model ?? parentModel)
      if (requestedVariant) yield* checkVariant(model, requestedVariant)
      // Reasoning effort belongs to the model it was chosen for, so it only carries over
      // when the subagent ends up on the caller's own model — which covers the ordinary
      // fork, a continuation of the caller's turn. Any other model gets its own default
      // unless the call asked for something specific.
      const sameModel = model.providerID === parentModel.providerID && model.modelID === parentModel.modelID
      const resolvedVariant = requestedVariant ?? (sameModel ? variant : undefined)

      /**
       * A subagent that has to report a shape is asked for it the same way the caller
       * would be: `session/prompt.ts` installs its `StructuredOutput` tool with
       * `toolChoice: "required"`, so the child cannot answer in prose at all and the
       * parent never parses one. The schema is only honoured when the field is exposed,
       * matching how `model` and `variant` behave with their flag off -- a call that
       * passes it anyway gets the ordinary text answer rather than a silent half-mode.
       * Checked here, alongside the model, so an unusable schema fails the call before a
       * child session exists rather than after.
       */
      const requestedSchema = flags.experimentalSubagentSchema ? params.schema : undefined
      if (requestedSchema && (Array.isArray(requestedSchema) || Object.keys(requestedSchema).length === 0)) {
        return yield* Effect.fail(
          new Error('schema must be a non-empty JSON Schema object, for example {"type":"object","properties":{...}}.'),
        )
      }

      const session = params.task_id
        ? yield* sessions.get(SessionID.make(params.task_id)).pipe(Effect.catchCause(() => Effect.succeed(undefined)))
        : undefined
      const childPermission = deriveSubagentSessionPermission({
        parentSessionPermission: parent.permission ?? [],
        subagent: next,
      })
      // `todowrite` and `task` are already handled — with the right precedence —
      // by deriveSubagentSessionPermission.
      const childToolDenies = [
        ...(cfg.experimental?.primary_tools?.map((permission) => ({
          permission,
          pattern: "*" as const,
          action: "deny" as const,
        })) ?? []),
      ]
      const childRuleset = [
        ...childPermission,
        ...childToolDenies.filter(
          (deny) =>
            !childPermission.some(
              (rule) =>
                rule.permission === deny.permission && rule.pattern === deny.pattern && rule.action === deny.action,
            ),
        ),
      ]
      const nextSession =
        session ??
        (yield* forking
          ? // Copy the transcript up to — but not including — the message this call
            // lives in, so the fork sees everything the caller knows and nothing of
            // the half-finished turn that launched it.
            sessions.fork({
              sessionID: ctx.sessionID,
              messageID: ctx.messageID,
              parentID: ctx.sessionID,
              title: params.description + " (fork)",
              agent: next.name,
              permission: childRuleset,
            })
          : sessions.create({
              parentID: ctx.sessionID,
              title: params.description + ` (@${next.name} subagent)`,
              agent: next.name,
              permission: childRuleset,
            }))

      const metadata = {
        parentSessionId: ctx.sessionID,
        sessionId: nextSession.id,
        model,
        ...(resolvedVariant ? { variant: resolvedVariant } : {}),
        ...(forking ? { fork: true } : {}),
        ...(runInBackground ? { background: true } : {}),
      }

      yield* ctx.metadata({
        title: params.description,
        metadata,
      })

      const ops = ctx.extra?.promptOps as TaskPromptOps
      if (!ops) return yield* Effect.fail(new Error("TaskTool requires promptOps in ctx.extra"))

      const runTask = Effect.fn("TaskTool.runTask")(function* () {
        const parts = yield* ops.resolvePromptParts(params.prompt)
        const result = yield* ops.prompt({
          messageID: MessageID.ascending(),
          sessionID: nextSession.id,
          model: {
            modelID: model.modelID,
            providerID: model.providerID,
          },
          // Whether this subagent inherits the caller's reasoning effort or takes one the
          // call named for it is already settled above, alongside the model it belongs to.
          variant: resolvedVariant,
          agent: next.name,
          parts,
          ...(requestedSchema
            ? { format: { type: "json_schema" as const, schema: requestedSchema, retryCount: 0 } }
            : {}),
        })
        if (requestedSchema) {
          const structured = result.info.role === "assistant" ? result.info.structured : undefined
          /**
           * Failing loudly, because the alternative is worse than an error: a required
           * tool choice can end a turn with no text part at all, so a child that never
           * called `StructuredOutput` would otherwise hand back an empty string that
           * reads like a successful empty answer. In background mode the registry turns
           * this into `status: "error"`, which is exactly what it is.
           */
          if (structured === undefined) {
            const failure = result.info.role === "assistant" ? result.info.error : undefined
            const reported = failure ? ("message" in failure.data ? failure.data.message : failure.name) : undefined
            return yield* Effect.fail(
              new Error(
                [
                  `The subagent did not produce output matching the requested schema${reported ? ` (${reported})` : ""}.`,
                  "Re-run it with a simpler schema, or drop schema to get its answer as text.",
                ].join(" "),
              ),
            )
          }
          return JSON.stringify(structured, null, 2)
        }
        return result.parts.findLast((item) => item.type === "text")?.text ?? ""
      })

      const inject = Effect.fn("TaskTool.injectBackgroundResult")(function* (
        state: "completed" | "error" | "cancelled",
        text: string,
        info?: BackgroundJob.Info,
      ) {
        const currentParent = yield* sessions.get(ctx.sessionID)
        const counted = yield* TaskUsage.collectUsage(sessions, nextSession.id)
        const started = info?.started_at ?? Date.now()
        yield* ops
          .prompt({
            sessionID: ctx.sessionID,
            agent: currentParent.agent ?? ctx.agent,
            variant,
            parts: [
              {
                type: "text",
                synthetic: true,
                text: renderOutput({
                  sessionID: nextSession.id,
                  state,
                  summary: `Background task ${NOTIFICATION_VERB[state]}: ${params.description}`,
                  usage: { duration_ms: (info?.completed_at ?? Date.now()) - started, ...counted },
                  text,
                  next: `Re-read this with task_output({ task_id: "${nextSession.id}" }); continue the same subagent with task({ task_id: "${nextSession.id}", ... }).`,
                }),
              },
            ],
          })
          .pipe(Effect.ignore, Effect.forkIn(scope, { startImmediately: true }))
      })

      /**
       * Delivered exactly once, and for every way a task can end. A cancelled task used
       * to notify nothing at all, which left the parent waiting on a message that was
       * never coming -- so a stop reports whatever the subagent had already said, the
       * same as Claude Code does for a killed agent.
       */
      const notified = yield* Ref.make(false)
      const notify = Effect.fn("TaskTool.notifyBackgroundResult")(function* (jobID: string) {
        yield* background.wait({ id: jobID }).pipe(
          Effect.flatMap((result) =>
            Effect.gen(function* () {
              const info = result.info
              if (!info || info.status === "running") return
              if (yield* Ref.getAndSet(notified, true)) return
              if (info.status === "error") {
                yield* inject("error", info.error ?? "", info)
                return
              }
              const text = info.output?.trim() ? info.output : yield* lastReport(sessions, nextSession.id)
              if (info.status === "cancelled") {
                yield* inject(
                  "cancelled",
                  text ?? "The task was stopped before it reported anything. Anything it wrote to disk is still there.",
                  info,
                )
                return
              }
              yield* inject("completed", text ?? "", info)
            }),
          ),
          Effect.forkIn(scope, { startImmediately: true }),
        )
      })

      if (yield* background.extend({ id: nextSession.id, run: runTask() })) {
        return {
          title: params.description,
          metadata: {
            ...metadata,
            background: true,
            jobId: nextSession.id,
          },
          output: renderOutput({
            sessionID: nextSession.id,
            state: "running",
            summary: "Background task updated",
            text: BACKGROUND_UPDATED,
          }),
        }
      }

      const info = yield* background.start({
        id: nextSession.id,
        type: id,
        title: params.description,
        metadata,
        onPromote: Effect.all([
          ctx.metadata({
            title: params.description,
            metadata: { ...metadata, background: true, jobId: nextSession.id },
          }),
          notify(nextSession.id),
        ]),
        run: runTask().pipe(Effect.onInterrupt(() => ops.cancel(nextSession.id))),
      })

      function backgroundResult() {
        return {
          title: params.description,
          metadata: {
            ...metadata,
            background: true,
            jobId: info.id,
          },
          output: renderOutput({
            sessionID: nextSession.id,
            state: "running",
            summary: "Background task started",
            text: BACKGROUND_STARTED,
          }),
        }
      }

      if (runInBackground) {
        yield* notify(info.id)
        return backgroundResult()
      }

      const runCancel = yield* EffectBridge.make()
      const cancel = ops.cancel(nextSession.id)

      function onAbort() {
        runCancel.fork(cancel)
      }

      return yield* Effect.acquireUseRelease(
        Effect.sync(() => {
          ctx.abort.addEventListener("abort", onAbort)
        }),
        () =>
          Effect.gen(function* () {
            const result = yield* Effect.raceFirst(
              background.wait({ id: nextSession.id }).pipe(Effect.map((waited) => waited.info)),
              background.waitForPromotion(nextSession.id),
            )
            if (result?.metadata?.background === true) return backgroundResult()
            if (result?.status === "error") return yield* Effect.fail(new Error(result.error ?? "Task failed"))
            if (result?.status === "cancelled") return yield* Effect.fail(new Error("Task cancelled"))
            // A foreground result carries the same usage line a notification does: the
            // decision it informs -- whether the next fan-out is worth this price -- is
            // the same one either way.
            const counted = yield* TaskUsage.collectUsage(sessions, nextSession.id)
            return {
              title: params.description,
              metadata,
              output: renderOutput({
                sessionID: nextSession.id,
                state: "completed",
                usage: {
                  duration_ms: (result?.completed_at ?? Date.now()) - (result?.started_at ?? info.started_at),
                  ...counted,
                },
                text: result?.output ?? "",
                next: `Continue this same subagent with task({ task_id: "${nextSession.id}", ... }) instead of briefing a fresh one.`,
              }),
            }
          }),
        (_, exit) =>
          Effect.gen(function* () {
            if (Exit.hasInterrupts(exit))
              yield* Effect.all([cancel, background.cancel(nextSession.id)], { discard: true })
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                ctx.abort.removeEventListener("abort", onAbort)
              }),
            ),
          ),
      )
    })

    // `Parameters` always accepts every field so a call that names one is rejected with
    // the schema's own message rather than silently ignored; the schema handed to the
    // model only advertises the fields this deployment actually honours.
    const exposed = Schema.Struct({
      ...BaseParameterFields,
      ...(flags.experimentalSubagentModel ? ModelParameterFields : {}),
      ...(flags.experimentalBackgroundSubagents ? BackgroundParameterFields : {}),
      ...(flags.experimentalSubagentSchema ? SchemaParameterFields : {}),
    })

    return {
      description: [
        DESCRIPTION,
        flags.experimentalForkSubagents ? FORK_DESCRIPTION : undefined,
        flags.experimentalSubagentModel ? MODEL_DESCRIPTION : undefined,
        flags.experimentalBackgroundSubagents ? BACKGROUND_DESCRIPTION : undefined,
        flags.experimentalSubagentSchema ? SCHEMA_DESCRIPTION : undefined,
      ]
        .filter(Boolean)
        .join("\n\n"),
      parameters: Parameters,
      jsonSchema: ToolJsonSchema.fromSchema(exposed),
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context) =>
        run(params, ctx).pipe(Effect.orDie),
    }
  }),
)
