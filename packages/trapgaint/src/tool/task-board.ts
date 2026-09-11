import { Effect, Schema } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { Storage } from "@/storage/storage"
import DESCRIPTION_CREATE from "./task-create.txt"
import DESCRIPTION_GET from "./task-get.txt"
import DESCRIPTION_LIST from "./task-list.txt"
import DESCRIPTION_UPDATE from "./task-update.txt"
import * as Tool from "./tool"

/** A board entry. Kept deliberately close to the shape the model writes so the
 *  stored JSON reads the same as the tool output. */
export type Record = {
  id: string
  subject: string
  description: string
  activeForm?: string
  status: "pending" | "in_progress" | "completed"
  owner?: string
  blocks: string[]
  blockedBy: string[]
  metadata?: { [key: string]: unknown }
  /** Which session filed it — the board is shared, so authorship is worth keeping. */
  sessionID: string
  time: { created: number; updated: number }
}

const Status = Schema.Literals(["pending", "in_progress", "completed"])

export const CreateParameters = Schema.Struct({
  subject: Schema.String.annotate({
    description: 'A brief imperative title, e.g. "Fix authentication bug in login flow".',
  }),
  description: Schema.String.annotate({
    description: "What needs to be done, with enough context that someone else could pick it up.",
  }),
  activeForm: Schema.optional(Schema.String).annotate({
    description: 'Present continuous form shown while the task runs, e.g. "Fixing authentication bug".',
  }),
  owner: Schema.optional(Schema.String).annotate({
    description: "Who is taking it, if anyone yet. Leave unset to leave it claimable.",
  }),
  metadata: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)).annotate({
    description: "Arbitrary extra fields to keep with the task.",
  }),
})

type CreateMetadata = { id: string; subject: string; status: string }

export const GetParameters = Schema.Struct({
  taskId: Schema.String.annotate({ description: "The id of the task to read, as shown by task_list." }),
})

type GetMetadata = { id: string; status: string; blockedBy: number }

export const ListParameters = Schema.Struct({
  status: Schema.optional(Schema.Literals(["all", "pending", "in_progress", "completed", "open"])).annotate({
    description: 'Which tasks to list. "open" is everything not completed. Defaults to "all".',
  }),
  owner: Schema.optional(Schema.String).annotate({
    description: "Only list tasks with this owner.",
  }),
})

type ListMetadata = { count: number; open: number }

export const UpdateParameters = Schema.Struct({
  taskId: Schema.String.annotate({ description: "The id of the task to update, as shown by task_list." }),
  status: Schema.optional(Schema.Literals(["pending", "in_progress", "completed", "deleted"])).annotate({
    description: 'New status. "deleted" removes the task from the board for good.',
  }),
  subject: Schema.optional(Schema.String).annotate({ description: "Replacement title." }),
  description: Schema.optional(Schema.String).annotate({ description: "Replacement description." }),
  activeForm: Schema.optional(Schema.String).annotate({ description: "Replacement present continuous form." }),
  owner: Schema.optional(Schema.String).annotate({
    description: 'Who owns it now. Pass an empty string to release it.',
  }),
  addBlocks: Schema.optional(Schema.mutable(Schema.Array(Schema.String))).annotate({
    description: "Task ids that cannot start until this one completes.",
  }),
  addBlockedBy: Schema.optional(Schema.mutable(Schema.Array(Schema.String))).annotate({
    description: "Task ids that must complete before this one can start.",
  }),
  metadata: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)).annotate({
    description: "Metadata keys to merge in. Set a key to null to drop it.",
  }),
})

type UpdateMetadata = { id: string; status: string; changed: string[] }

const PREFIX = "task"

function label(status: Record["status"]) {
  return status === "in_progress" ? "in_progress" : status
}

/** One list row: `#3 [pending] Fix login (owner: explore) blocked by: #1`. */
function summarize(item: Record, open: Set<string>) {
  const blocked = item.blockedBy.filter((id) => open.has(id))
  return [
    `#${item.id} [${label(item.status)}] ${item.subject}`,
    item.owner ? ` (owner: ${item.owner})` : "",
    blocked.length ? ` blocked by: ${blocked.map((id) => `#${id}`).join(", ")}` : "",
  ].join("")
}

const board = Effect.fnUntraced(function* (storage: Storage.Interface) {
  const ctx = yield* InstanceState.context
  const project = ctx.project.id
  const key = (id: string) => [PREFIX, project, id]

  const read = Effect.fnUntraced(function* (id: string) {
    return yield* storage.read<Record>(key(id)).pipe(Effect.catch(() => Effect.succeed(undefined)))
  })

  const all = Effect.fnUntraced(function* () {
    const keys = yield* storage.list([PREFIX, project]).pipe(Effect.catch(() => Effect.succeed([] as string[][])))
    const items = yield* Effect.forEach(
      keys.map((parts) => parts.at(-1)).filter((id): id is string => Boolean(id)),
      (id) => read(id),
      { concurrency: 10 },
    )
    return items
      .filter((item): item is Record => Boolean(item))
      .toSorted((a, b) => Number(a.id) - Number(b.id) || a.id.localeCompare(b.id))
  })

  /** Ids are small integers so the model can say "#3" in prose. Two sessions
   *  filing at the same instant can race; the retry keeps the loser from
   *  overwriting the winner. */
  const allocate = Effect.fnUntraced(function* () {
    const items = yield* all()
    let next = items.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1
    for (let attempt = 0; attempt < 25; attempt++) {
      const taken = yield* read(String(next))
      if (!taken) return String(next)
      next++
    }
    return String(Date.now())
  })

  const write = (item: Record) => storage.write(key(item.id), item).pipe(Effect.orDie)

  /** Links are stored on both ends so either side reads correctly on its own. */
  const link = Effect.fnUntraced(function* (from: string, to: string) {
    const target = yield* read(to)
    if (!target) return false
    if (!target.blockedBy.includes(from)) {
      target.blockedBy.push(from)
      target.time.updated = Date.now()
      yield* write(target)
    }
    return true
  })

  const unlink = Effect.fnUntraced(function* (id: string) {
    const items = yield* all()
    for (const item of items) {
      if (!item.blocks.includes(id) && !item.blockedBy.includes(id)) continue
      item.blocks = item.blocks.filter((other) => other !== id)
      item.blockedBy = item.blockedBy.filter((other) => other !== id)
      item.time.updated = Date.now()
      yield* write(item)
    }
  })

  return { key, read, all, allocate, write, link, unlink, remove: (id: string) => storage.remove(key(id)).pipe(Effect.orDie) }
})

export const TaskCreateTool = Tool.define<typeof CreateParameters, CreateMetadata, Storage.Service>(
  "task_create",
  Effect.gen(function* () {
    const storage = yield* Storage.Service

    return {
      description: DESCRIPTION_CREATE,
      parameters: CreateParameters,
      execute: (params: Schema.Schema.Type<typeof CreateParameters>, ctx: Tool.Context<CreateMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "task_create",
            patterns: ["*"],
            always: ["*"],
            metadata: { subject: params.subject },
          })

          const store = yield* board(storage)
          const id = yield* store.allocate()
          const now = Date.now()
          const item: Record = {
            id,
            subject: params.subject,
            description: params.description,
            activeForm: params.activeForm,
            status: "pending",
            owner: params.owner || undefined,
            blocks: [],
            blockedBy: [],
            metadata: params.metadata,
            sessionID: ctx.sessionID,
            time: { created: now, updated: now },
          }
          yield* store.write(item)

          return {
            title: `#${id} ${params.subject}`,
            metadata: { id, subject: params.subject, status: item.status },
            output: [
              `Created task #${id}: ${params.subject}`,
              item.owner ? `Owner: ${item.owner}` : undefined,
              "",
              "It is pending and visible to every session in this project. Claim it with task_update({ taskId, status: \"in_progress\", owner }).",
            ]
              .filter((line) => line !== undefined)
              .join("\n"),
          }
        }),
    }
  }),
)

export const TaskGetTool = Tool.define<typeof GetParameters, GetMetadata, Storage.Service>(
  "task_get",
  Effect.gen(function* () {
    const storage = yield* Storage.Service

    return {
      description: DESCRIPTION_GET,
      parameters: GetParameters,
      execute: (params: Schema.Schema.Type<typeof GetParameters>, ctx: Tool.Context<GetMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "task_get",
            patterns: [params.taskId, "*"],
            always: ["*"],
            metadata: { taskId: params.taskId },
          })

          const store = yield* board(storage)
          const item = yield* store.read(params.taskId)
          if (!item) {
            const known = yield* store.all()
            throw new Error(
              `No task #${params.taskId} on this project's board. Known ids: ${known.map((other) => `#${other.id}`).join(", ") || "none"}`,
            )
          }

          const items = yield* store.all()
          const byID = new Map(items.map((other) => [other.id, other] as const))
          const describe = (ids: string[]) =>
            ids
              .map((id) => {
                const other = byID.get(id)
                return other ? `#${id} [${label(other.status)}] ${other.subject}` : `#${id} (missing)`
              })
              .join("\n  ")
          const openBlockers = item.blockedBy.filter((id) => byID.get(id)?.status !== "completed")

          return {
            title: `#${item.id} ${item.subject}`,
            metadata: { id: item.id, status: item.status, blockedBy: openBlockers.length },
            output: [
              `#${item.id} ${item.subject}`,
              `Status: ${label(item.status)}${item.owner ? ` — owner ${item.owner}` : ""}`,
              item.activeForm ? `Active form: ${item.activeForm}` : undefined,
              "",
              item.description,
              item.blockedBy.length ? `\nBlocked by:\n  ${describe(item.blockedBy)}` : undefined,
              item.blocks.length ? `\nBlocks:\n  ${describe(item.blocks)}` : undefined,
              item.metadata && Object.keys(item.metadata).length
                ? `\nMetadata: ${JSON.stringify(item.metadata)}`
                : undefined,
              openBlockers.length
                ? `\n${openBlockers.length} blocker${openBlockers.length === 1 ? "" : "s"} still open — resolve ${openBlockers
                    .map((id) => `#${id}`)
                    .join(", ")} before starting this.`
                : undefined,
            ]
              .filter((line) => line !== undefined)
              .join("\n"),
          }
        }),
    }
  }),
)

export const TaskListTool = Tool.define<typeof ListParameters, ListMetadata, Storage.Service>(
  "task_list",
  Effect.gen(function* () {
    const storage = yield* Storage.Service

    return {
      description: DESCRIPTION_LIST,
      parameters: ListParameters,
      execute: (params: Schema.Schema.Type<typeof ListParameters>, ctx: Tool.Context<ListMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({ permission: "task_list", patterns: ["*"], always: ["*"], metadata: {} })

          const store = yield* board(storage)
          const items = yield* store.all()
          const open = new Set(items.filter((item) => item.status !== "completed").map((item) => item.id))
          const wanted = items.filter((item) => {
            if (params.owner && item.owner !== params.owner) return false
            if (!params.status || params.status === "all") return true
            if (params.status === "open") return item.status !== "completed"
            return item.status === params.status
          })

          if (wanted.length === 0) {
            return {
              title: "Empty board",
              metadata: { count: 0, open: open.size },
              output:
                items.length === 0
                  ? "This project's task board is empty. File one with task_create({ subject, description })."
                  : `No tasks match. The board has ${items.length} task${items.length === 1 ? "" : "s"}.`,
            }
          }

          const claimable = wanted.filter(
            (item) => item.status === "pending" && !item.owner && !item.blockedBy.some((id) => open.has(id)),
          )

          return {
            title: `${wanted.length} task${wanted.length === 1 ? "" : "s"}`,
            metadata: { count: wanted.length, open: open.size },
            output: [
              ...wanted.map((item) => summarize(item, open)),
              "",
              claimable.length
                ? `Ready to start: ${claimable.map((item) => `#${item.id}`).join(", ")}. Read one with task_get({ taskId }).`
                : "Nothing is unblocked and unclaimed right now.",
            ].join("\n"),
          }
        }),
    }
  }),
)

export const TaskUpdateTool = Tool.define<typeof UpdateParameters, UpdateMetadata, Storage.Service>(
  "task_update",
  Effect.gen(function* () {
    const storage = yield* Storage.Service

    return {
      description: DESCRIPTION_UPDATE,
      parameters: UpdateParameters,
      execute: (params: Schema.Schema.Type<typeof UpdateParameters>, ctx: Tool.Context<UpdateMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "task_update",
            patterns: [`${params.status ?? "edit"}:${params.taskId}`, params.taskId, "*"],
            always: [`${params.status ?? "edit"}:*`, "*"],
            metadata: { taskId: params.taskId, status: params.status },
          })

          const store = yield* board(storage)
          const item = yield* store.read(params.taskId)
          if (!item) {
            const known = yield* store.all()
            throw new Error(
              `No task #${params.taskId} on this project's board. Known ids: ${known.map((other) => `#${other.id}`).join(", ") || "none"}`,
            )
          }

          if (params.status === "deleted") {
            yield* store.unlink(item.id)
            yield* store.remove(item.id)
            return {
              title: `#${item.id} deleted`,
              metadata: { id: item.id, status: "deleted", changed: ["status"] },
              output: `Deleted task #${item.id} (${item.subject}) and removed it from other tasks' dependencies.`,
            }
          }

          const changed: string[] = []
          if (params.subject !== undefined && params.subject !== item.subject) {
            item.subject = params.subject
            changed.push("subject")
          }
          if (params.description !== undefined && params.description !== item.description) {
            item.description = params.description
            changed.push("description")
          }
          if (params.activeForm !== undefined && params.activeForm !== item.activeForm) {
            item.activeForm = params.activeForm
            changed.push("activeForm")
          }
          if (params.owner !== undefined) {
            const next = params.owner || undefined
            if (next !== item.owner) {
              item.owner = next
              changed.push("owner")
            }
          }
          if (params.status !== undefined && params.status !== item.status) {
            item.status = params.status
            changed.push("status")
          }
          if (params.metadata) {
            const merged: { [key: string]: unknown } = { ...(item.metadata ?? {}) }
            for (const [name, value] of Object.entries(params.metadata)) {
              if (value === null) delete merged[name]
              else merged[name] = value
            }
            item.metadata = Object.keys(merged).length ? merged : undefined
            changed.push("metadata")
          }

          const missing: string[] = []
          for (const other of params.addBlocks ?? []) {
            if (other === item.id) continue
            if (!(yield* store.link(item.id, other))) {
              missing.push(other)
              continue
            }
            if (!item.blocks.includes(other)) {
              item.blocks.push(other)
              changed.push("blocks")
            }
          }
          for (const other of params.addBlockedBy ?? []) {
            if (other === item.id) continue
            const target = yield* store.read(other)
            if (!target) {
              missing.push(other)
              continue
            }
            if (!item.blockedBy.includes(other)) {
              item.blockedBy.push(other)
              changed.push("blockedBy")
            }
            if (!target.blocks.includes(item.id)) {
              target.blocks.push(item.id)
              target.time.updated = Date.now()
              yield* store.write(target)
            }
          }

          item.time.updated = Date.now()
          yield* store.write(item)

          const items = yield* store.all()
          const open = new Set(items.filter((other) => other.status !== "completed").map((other) => other.id))
          const unblocked =
            item.status === "completed"
              ? items.filter(
                  (other) =>
                    other.blockedBy.includes(item.id) &&
                    other.status !== "completed" &&
                    !other.blockedBy.some((id) => id !== item.id && open.has(id)),
                )
              : []

          return {
            title: `#${item.id} ${label(item.status)}`,
            metadata: { id: item.id, status: item.status, changed: [...new Set(changed)] },
            output: [
              changed.length
                ? `Updated task #${item.id} (${[...new Set(changed)].join(", ")}).`
                : `Task #${item.id} was already in that state; nothing changed.`,
              summarize(item, open),
              missing.length
                ? `\nNo task on this board has ${missing.map((id) => `#${id}`).join(", ")}, so ${missing.length === 1 ? "that link" : "those links"} was not made.`
                : undefined,
              unblocked.length
                ? `\nNow unblocked: ${unblocked.map((other) => `#${other.id} ${other.subject}`).join("; ")}`
                : undefined,
            ]
              .filter((line) => line !== undefined)
              .join("\n"),
          }
        }),
    }
  }),
)
