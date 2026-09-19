import { afterEach, describe, expect } from "bun:test"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Cause, Effect, Exit } from "effect"
import { Agent } from "@/agent/agent"
import { MessageID, SessionID } from "@/session/schema"
import { Storage } from "@/storage/storage"
import { TaskCreateTool, TaskGetTool, TaskListTool, TaskUpdateTool } from "@/tool/task-board"
import { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(async () => {
  await disposeAllInstances()
})

const it = testEffect(
  LayerNode.compile(LayerNode.group([Storage.node, FSUtil.node, CrossSpawnSpawner.node, Truncate.node, Agent.node])),
)

/** The board is keyed by project, and a directory with no VCS is the `global` project —
 *  so without a repo per test every case would file onto one shared board and read each
 *  other's tasks. `git: true` is what makes each tmpdir its own project. */
const isolated = { git: true } as const

/** The board only reads `sessionID` off the context, so the rest is the minimum a tool
 *  call needs to run: an allow-everything `ask`, and nowhere for metadata to go. */
function makeCtx(session = SessionID.descending()): Tool.Context<any> {
  return {
    sessionID: session,
    messageID: MessageID.ascending(),
    agent: "build",
    abort: new AbortController().signal,
    messages: [],
    metadata() {
      return Effect.void
    },
    ask() {
      return Effect.void
    },
  }
}

/** Every test needs all four tools, and each one is its own `Tool.define`. */
const tools = Effect.gen(function* () {
  return {
    create: yield* (yield* TaskCreateTool).init(),
    get: yield* (yield* TaskGetTool).init(),
    list: yield* (yield* TaskListTool).init(),
    update: yield* (yield* TaskUpdateTool).init(),
  }
})

const id = (result: { metadata: unknown }) => (result.metadata as { id: string }).id

describe("task board", () => {
  it.instance(
    "starts empty, and says so in a way that suggests the next move",
    () =>
      Effect.gen(function* () {
        const board = yield* tools
        const result = yield* board.list.execute({}, makeCtx())

        expect(result.metadata).toMatchObject({ count: 0, open: 0 })
        expect(result.output).toContain("task board is empty")
        expect(result.output).toContain("task_create")
      }),
    isolated,
  )

  it.instance(
    "hands out small readable ids in filing order",
    () =>
      Effect.gen(function* () {
        const board = yield* tools
        const ctx = makeCtx()

        const first = yield* board.create.execute({ subject: "Fix login", description: "It 500s" }, ctx)
        const second = yield* board.create.execute({ subject: "Add tests", description: "For the fix" }, ctx)

        expect(id(first)).toBe("1")
        expect(id(second)).toBe("2")
        expect(first.output).toContain("Created task #1: Fix login")
        expect(first.title).toBe("#1 Fix login")
      }),
    isolated,
  )

  it.instance(
    "is one board for the whole project, not one per session",
    () =>
      Effect.gen(function* () {
        const board = yield* tools
        yield* board.create.execute({ subject: "Filed by one", description: "…" }, makeCtx())

        // A different session id is a different agent reading the same board; that
        // sharing is the entire reason these tools exist rather than todowrite.
        const listed = yield* board.list.execute({}, makeCtx())
        expect(listed.output).toContain("#1 [pending] Filed by one")
      }),
    isolated,
  )

  it.instance(
    "records a dependency on both ends so either task reads correctly alone",
    () =>
      Effect.gen(function* () {
        const board = yield* tools
        const ctx = makeCtx()
        yield* board.create.execute({ subject: "Write the parser", description: "…" }, ctx)
        yield* board.create.execute({ subject: "Wire the parser up", description: "…" }, ctx)

        yield* board.update.execute({ taskId: "2", addBlockedBy: ["1"] }, ctx)

        const blocked = yield* board.get.execute({ taskId: "2" }, ctx)
        expect(blocked.output).toContain("Blocked by:")
        expect(blocked.output).toContain("#1 [pending] Write the parser")
        expect(blocked.metadata).toMatchObject({ blockedBy: 1 })

        // The blocker was not the task being updated, and still learns about the link.
        const blocker = yield* board.get.execute({ taskId: "1" }, ctx)
        expect(blocker.output).toContain("Blocks:")
        expect(blocker.output).toContain("#2 [pending] Wire the parser up")
      }),
    isolated,
  )

  it.instance(
    "will not list a blocked task as ready, and announces it when it becomes ready",
    () =>
      Effect.gen(function* () {
        const board = yield* tools
        const ctx = makeCtx()
        yield* board.create.execute({ subject: "Write the parser", description: "…" }, ctx)
        yield* board.create.execute({ subject: "Wire the parser up", description: "…" }, ctx)
        yield* board.update.execute({ taskId: "2", addBlockedBy: ["1"] }, ctx)

        const before = yield* board.list.execute({}, ctx)
        expect(before.output).toContain("blocked by: #1")
        expect(before.output).toContain("Ready to start: #1.")
        expect(before.output).not.toContain("Ready to start: #1, #2")

        const done = yield* board.update.execute({ taskId: "1", status: "completed" }, ctx)
        expect(done.output).toContain("Now unblocked: #2 Wire the parser up")

        const after = yield* board.list.execute({ status: "open" }, ctx)
        expect(after.metadata).toMatchObject({ count: 1, open: 1 })
        expect(after.output).toContain("Ready to start: #2.")
        // A completed blocker is no longer a blocker, so the row stops saying it is.
        expect(after.output).not.toContain("blocked by")
      }),
    isolated,
  )

  it.instance(
    "does not leave a deleted task behind as somebody else's blocker",
    () =>
      Effect.gen(function* () {
        const board = yield* tools
        const ctx = makeCtx()
        yield* board.create.execute({ subject: "Doomed", description: "…" }, ctx)
        yield* board.create.execute({ subject: "Survivor", description: "…" }, ctx)
        yield* board.update.execute({ taskId: "2", addBlockedBy: ["1"] }, ctx)

        const deleted = yield* board.update.execute({ taskId: "1", status: "deleted" }, ctx)
        expect(deleted.output).toContain("Deleted task #1")
        expect(deleted.metadata).toMatchObject({ id: "1", status: "deleted" })

        const survivor = yield* board.get.execute({ taskId: "2" }, ctx)
        expect(survivor.output).not.toContain("Blocked by")
        expect(survivor.metadata).toMatchObject({ blockedBy: 0 })
      }),
    isolated,
  )

  it.instance(
    "filters by owner and status, and releases an owner on an empty string",
    () =>
      Effect.gen(function* () {
        const board = yield* tools
        const ctx = makeCtx()
        yield* board.create.execute({ subject: "Mine", description: "…", owner: "explore" }, ctx)
        yield* board.create.execute({ subject: "Nobody's", description: "…" }, ctx)

        const mine = yield* board.list.execute({ owner: "explore" }, ctx)
        expect(mine.output).toContain("#1 [pending] Mine (owner: explore)")
        expect(mine.output).not.toContain("Nobody's")

        const released = yield* board.update.execute({ taskId: "1", owner: "" }, ctx)
        expect(released.metadata).toMatchObject({ changed: ["owner"] })
        expect(released.output).not.toContain("owner:")

        const completed = yield* board.list.execute({ status: "completed" }, ctx)
        expect(completed.output).toContain("No tasks match")
      }),
    isolated,
  )

  it.instance(
    "names the ids it does have when asked for one it does not",
    () =>
      Effect.gen(function* () {
        const board = yield* tools
        const ctx = makeCtx()
        yield* board.create.execute({ subject: "The only one", description: "…" }, ctx)

        const exit = yield* Effect.exit(board.get.execute({ taskId: "42" }, ctx))
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
          const error = Cause.squash(exit.cause) as Error
          expect(error.message).toContain("No task #42")
          expect(error.message).toContain("Known ids: #1")
        }

        // A link to a task that does not exist is reported rather than silently dropped.
        const linked = yield* board.update.execute({ taskId: "1", addBlockedBy: ["42"] }, ctx)
        expect(linked.output).toContain("#42")
        expect(linked.output).toContain("was not made")
      }),
    isolated,
  )
})
