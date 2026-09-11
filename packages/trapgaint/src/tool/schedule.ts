import { Duration, Effect, FiberMap, Schema, Scope } from "effect"
import { BackgroundJob } from "@/background/job"
import { InstanceState } from "@/effect/instance-state"
import { Session } from "@/session/session"
import { MessageID, SessionID } from "@/session/schema"
import { Storage } from "@/storage/storage"
import { Cron } from "./cron"
import type { TaskPromptOps } from "./task"
import DESCRIPTION from "./schedule.txt"
import * as Tool from "./tool"

const PREFIX = "schedule"
const LIMIT = 20
/** A fire that missed its minute by more than this is a machine that was asleep,
 *  not a schedule — skip it instead of replaying hours of prompts at once. */
const LATE_MS = 5 * 60 * 1000

export type Entry = {
  id: string
  cron: string
  prompt: string
  label?: string
  /** Fire once and delete: "at 3pm today", as opposed to "every day at 3pm". */
  once: boolean
  sessionID: SessionID
  agent: string
  time: { created: number; fired?: number }
}

export const Parameters = Schema.Struct({
  action: Schema.Literals(["create", "list", "delete"]).annotate({
    description: "create a schedule, list this project's schedules, or delete one by id.",
  }),
  cron: Schema.optional(Schema.String).annotate({
    description:
      "create: 5-field cron in local time — minute hour day-of-month month day-of-week. `*/15 * * * *`, `0 9 * * 1-5`.",
  }),
  prompt: Schema.optional(Schema.String).annotate({
    description:
      "create: what to send yourself when it fires. It arrives with no memory of this turn, so write it to stand alone.",
  }),
  label: Schema.optional(Schema.String).annotate({
    description: "create: a few words naming the schedule, shown to the user in the list.",
  }),
  once: Schema.optional(Schema.Boolean).annotate({
    description: "create: fire at the next match only, then delete the schedule. Defaults to false (recurring).",
  }),
  id: Schema.optional(Schema.String).annotate({ description: "delete: which schedule, as printed by list." }),
})

type Metadata = {
  action: string
  id?: string
  cron?: string
  next?: number
  count: number
}

function render(entry: Entry) {
  const label = entry.label ? ` label="${entry.label.replaceAll('"', "'")}"` : ""
  return [
    `<scheduled_prompt id="${entry.id}" cron="${entry.cron}"${label}>`,
    entry.prompt,
    "</scheduled_prompt>",
    "",
    "This fired on its schedule — the user did not just type it, and may not be watching.",
    "Do the work, keep the reply short, and do not ask whether to proceed.",
  ].join("\n")
}

function describe(entry: Entry, at: Date | undefined, armed: boolean) {
  const parts = [`#${entry.id}`, `[${entry.cron}]`]
  if (entry.label) parts.push(entry.label)
  if (entry.once) parts.push("(once)")
  if (at) parts.push(`— next ${at.toLocaleString()} (${Cron.until(at)})`)
  else parts.push("— never fires again")
  if (!armed) parts.push("[not armed: nothing has run this schedule since the app started]")
  if (entry.time.fired) parts.push(`— last fired ${new Date(entry.time.fired).toLocaleString()}`)
  return parts.join(" ")
}

export const ScheduleTool = Tool.define<
  typeof Parameters,
  Metadata,
  Storage.Service | Session.Service | BackgroundJob.Service | Scope.Scope
>(
  "schedule_cron",
  Effect.gen(function* () {
    const storage = yield* Storage.Service
    const sessions = yield* Session.Service
    const background = yield* BackgroundJob.Service
    /** One fiber per live schedule, so delete can stop it and re-arming an
     *  already-armed schedule is a no-op. Keyed by project so two projects
     *  in one process cannot collide on id. */
    const fibers = yield* FiberMap.make<string, void>()

    const store = Effect.fnUntraced(function* () {
      const instance = yield* InstanceState.context
      const project = instance.project.id
      const key = (id: string) => [PREFIX, project, id]
      const read = (id: string) =>
        storage.read<Entry>(key(id)).pipe(Effect.catch(() => Effect.succeed(undefined as Entry | undefined)))
      const write = (entry: Entry) => storage.write(key(entry.id), entry).pipe(Effect.orDie)
      const remove = (id: string) => storage.remove(key(id)).pipe(Effect.catch(() => Effect.void))
      const all = Effect.gen(function* () {
        const keys = yield* storage.list([PREFIX, project]).pipe(Effect.catch(() => Effect.succeed([])))
        const out: Entry[] = []
        for (const parts of keys) {
          const id = parts.at(-1)
          if (!id) continue
          const entry = yield* read(id)
          if (entry) out.push(entry)
        }
        return out.toSorted((a, b) => Number(a.id) - Number(b.id))
      })
      return { project, read, write, remove, all }
    })

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "schedule_cron",
            patterns: [params.action, "*"],
            always: ["*"],
            metadata: { action: params.action, cron: params.cron, label: params.label },
          })

          const st = yield* store()
          const ops = ctx.extra?.["promptOps"] as TaskPromptOps | undefined

          const fire = Effect.fnUntraced(function* (entry: Entry, promptOps: TaskPromptOps) {
            const target = yield* sessions
              .get(entry.sessionID)
              .pipe(Effect.catchCause(() => Effect.succeed(undefined)))
            // The session it was filed from is gone; a schedule with nowhere to
            // land is just a leak.
            if (!target) {
              yield* st.remove(entry.id)
              return false
            }
            const run = Effect.gen(function* () {
              const parts = yield* promptOps.resolvePromptParts(render(entry))
              yield* promptOps.prompt({
                messageID: MessageID.ascending(),
                sessionID: entry.sessionID,
                agent: target.agent ?? entry.agent,
                parts: parts.map((part) => (part.type === "text" ? { ...part, synthetic: true } : part)),
              })
              return ""
            })
            // A session that is mid-turn gets the prompt appended to its job, so
            // it lands when that turn ends instead of racing it.
            const extended = yield* background.extend({ id: entry.sessionID, run })
            if (!extended)
              yield* background.start({
                id: entry.sessionID,
                type: "schedule_cron",
                title: entry.label ?? entry.cron,
                metadata: { sessionId: entry.sessionID, background: true },
                run,
              })
            return true
          })

          const loop = Effect.fnUntraced(function* (id: string, promptOps: TaskPromptOps) {
            while (true) {
              const entry = yield* st.read(id)
              if (!entry) return
              const expr = Cron.safeParse(entry.cron)
              const at = expr ? Cron.next(expr, new Date()) : undefined
              if (!at) {
                yield* st.remove(id)
                return
              }
              yield* Effect.sleep(Duration.millis(Math.max(1000, at.getTime() - Date.now())))
              const current = yield* st.read(id)
              if (!current) return
              if (Date.now() - at.getTime() > LATE_MS) continue
              yield* st.write({ ...current, time: { ...current.time, fired: Date.now() } })
              const alive = yield* fire(current, promptOps)
              if (!alive) return
              if (current.once) {
                yield* st.remove(id)
                return
              }
            }
          })

          const arm = Effect.fnUntraced(function* (entry: Entry, promptOps: TaskPromptOps) {
            const key = `${st.project}:${entry.id}`
            if (yield* FiberMap.has(fibers, key)) return false
            yield* FiberMap.run(fibers, key, loop(entry.id, promptOps).pipe(Effect.ignore))
            return true
          })

          /** Nothing re-arms schedules on its own after a restart, so every call
           *  sweeps the store: the first `schedule_cron` of a process picks up
           *  whatever earlier ones left behind. */
          const sync = Effect.fnUntraced(function* (entries: Entry[], promptOps: TaskPromptOps) {
            let armed = 0
            for (const entry of entries) if (yield* arm(entry, promptOps)) armed++
            return armed
          })

          if (params.action === "create") {
            if (!params.cron) throw new Error("create needs a cron expression.")
            if (!params.prompt) throw new Error("create needs the prompt to send when it fires.")
            if (!ops) throw new Error("Schedules can only be created from inside a session turn.")
            const expr = Cron.safeParse(params.cron)
            if (!expr) throw new Error(Cron.explain(params.cron))
            const at = Cron.next(expr)
            if (!at) throw new Error(`"${params.cron.trim()}" never matches a real date, so it would never fire.`)
            const existing = yield* st.all
            if (existing.length >= LIMIT)
              throw new Error(`This project already has ${LIMIT} schedules. Delete one before adding another.`)
            const entry: Entry = {
              id: String(Math.max(0, ...existing.map((item) => Number(item.id) || 0)) + 1),
              cron: params.cron.trim(),
              prompt: params.prompt,
              label: params.label,
              once: params.once === true,
              sessionID: ctx.sessionID,
              agent: ctx.agent,
              time: { created: Date.now() },
            }
            yield* st.write(entry)
            yield* sync(existing, ops)
            yield* arm(entry, ops)
            return {
              title: entry.label ?? `#${entry.id} ${entry.cron}`,
              metadata: {
                action: "create",
                id: entry.id,
                cron: entry.cron,
                next: at.getTime(),
                count: existing.length + 1,
              },
              output: [
                `Schedule #${entry.id} is armed: ${entry.cron}${entry.once ? " (fires once, then deletes itself)" : ""}.`,
                `First fire ${at.toLocaleString()} (${Cron.until(at)}), as a message into this session.`,
                "It only fires while the app is running, and a fire missed by more than five minutes is skipped rather than replayed.",
              ].join("\n"),
            }
          }

          const entries = yield* st.all

          if (params.action === "list") {
            if (ops) yield* sync(entries, ops)
            if (entries.length === 0) {
              return {
                title: "No schedules",
                metadata: { action: "list", count: 0 },
                output: "This project has no schedules.",
              }
            }
            const lines: string[] = []
            for (const entry of entries) {
              const expr = Cron.safeParse(entry.cron)
              const at = expr ? Cron.next(expr) : undefined
              const armed = yield* FiberMap.has(fibers, `${st.project}:${entry.id}`)
              lines.push(describe(entry, at, armed))
            }
            return {
              title: `${entries.length} schedule${entries.length === 1 ? "" : "s"}`,
              metadata: { action: "list", count: entries.length },
              output: lines.join("\n"),
            }
          }

          if (!params.id) throw new Error("delete needs the id of a schedule, as printed by list.")
          const wanted = params.id.replace(/^#/, "").trim()
          const entry = entries.find((item) => item.id === wanted)
          if (!entry) {
            throw new Error(
              entries.length
                ? `No schedule #${wanted}. Known: ${entries.map((item) => `#${item.id} (${item.cron})`).join(", ")}`
                : "This project has no schedules to delete.",
            )
          }
          yield* FiberMap.remove(fibers, `${st.project}:${entry.id}`)
          yield* st.remove(entry.id)
          return {
            title: `Deleted #${entry.id}`,
            metadata: { action: "delete", id: entry.id, cron: entry.cron, count: entries.length - 1 },
            output: `Schedule #${entry.id} (${entry.cron}) is deleted and will not fire again.`,
          }
        }),
    }
  }),
)
