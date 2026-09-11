import { afterEach, describe, expect } from "bun:test"
import { Database } from "@trapgaint-ai/core/database/database"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { SessionProjector } from "@trapgaint-ai/core/session/projector"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { Ripgrep } from "@trapgaint-ai/core/ripgrep"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import type { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { Cause, Deferred, Effect, Exit } from "effect"
import { Agent } from "@/agent/agent"
import { BackgroundJob } from "@/background/job"
import { Config } from "@/config/config"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Provider } from "@/provider/provider"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Session } from "@/session/session"
import { SessionRunState } from "@/session/run-state"
import { SessionStatus } from "@/session/status"
import { MessageID, PartID, SessionID } from "@/session/schema"
import { AgentListTool, TaskOutputTool, TaskStopTool } from "@/tool/task-control"
import type { TaskPromptOps } from "@/tool/task"
import { Tool } from "@/tool/tool"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { bootstrapReplacement, disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(async () => {
  await disposeAllInstances()
})

const ref = { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test-model") }

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      Agent.node,
      BackgroundJob.node,
      EventV2Bridge.node,
      Config.node,
      CrossSpawnSpawner.node,
      Provider.node,
      Session.node,
      SessionProjector.node,
      SessionRunState.node,
      SessionStatus.node,
      Truncate.node,
      ToolRegistry.node,
      Database.node,
      RuntimeFlags.node,
      Ripgrep.node,
    ]),
    [bootstrapReplacement],
  ),
)

/** These three tools only read the session tree and the job registry, so a context is
 *  the caller's own session id and nothing else. `promptOps` is what `task_stop` reaches
 *  for to cancel the model request the child is blocked on. */
function makeCtx(sessionID: SessionID, extra?: { promptOps?: TaskPromptOps }): Tool.Context {
  return {
    sessionID,
    messageID: MessageID.ascending(),
    agent: "build",
    abort: new AbortController().signal,
    ...(extra ? { extra } : {}),
    messages: [],
    metadata() {
      return Effect.void
    },
    ask() {
      return Effect.void
    },
  }
}

/** One recorded assistant turn, because usage is counted off the child's transcript
 *  rather than off the job registry, which times a run but not what it cost. */
const record = Effect.fnUntraced(function* (
  sessions: Session.Interface,
  sessionID: SessionID,
  text: string,
  tokens: SessionV1.Assistant["tokens"] = { input: 100, output: 20, reasoning: 0, cache: { read: 5, write: 0 } },
) {
  const id = MessageID.ascending()
  yield* sessions.updateMessage({
    id,
    role: "assistant",
    parentID: MessageID.ascending(),
    sessionID,
    mode: "general",
    agent: "general",
    cost: 0,
    path: { cwd: "/tmp", root: "/tmp" },
    tokens,
    modelID: ref.modelID,
    providerID: ref.providerID,
    time: { created: Date.now() },
    finish: "stop",
  } satisfies SessionV1.Assistant)
  yield* sessions.updatePart({ id: PartID.ascending(), messageID: id, sessionID, type: "text", text })
  return id
})

function failure(exit: Exit.Exit<unknown, unknown>) {
  if (Exit.isSuccess(exit)) return ""
  const error = Cause.squash(exit.cause)
  return error instanceof Error ? error.message : String(error)
}

/** A job that will not finish until the test says so, which is the only honest way to
 *  hold a subagent in the "running" state the control tools have to report on. */
const running = Effect.fnUntraced(function* (id: string, title?: string) {
  const background = yield* BackgroundJob.Service
  const gate = yield* Deferred.make<string>()
  const info = yield* background.start({
    id,
    type: "task",
    ...(title ? { title } : {}),
    run: Deferred.await(gate),
  })
  return { info, finish: (text: string) => Deferred.done(gate, Exit.succeed(text)) }
})

/** A job that has already run to completion, waited on so its recorded output is there
 *  by the time a tool reads it. */
const finished = Effect.fnUntraced(function* (id: string, output: string, title?: string) {
  const background = yield* BackgroundJob.Service
  yield* background.start({ id, type: "task", ...(title ? { title } : {}), run: Effect.succeed(output) })
  return yield* background.wait({ id })
})

describe("agent_list", () => {
  it.instance("says so plainly when nothing has been launched", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const tool = yield* (yield* AgentListTool).init()

      const result = yield* tool.execute({}, makeCtx(chat.id))

      expect(result.title).toBe("No subagents")
      expect(result.output).toBe("This session has not launched any subagents.")
      expect(result.metadata.count).toBe(0)
      expect(result.metadata.running).toBe(0)
    }),
  )

  it.instance("shows each subagent's state, its model, and what it has spent", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const child = yield* sessions.create({
        parentID: chat.id,
        title: "audit the parser",
        model: { id: ref.modelID, providerID: ref.providerID },
      })
      yield* record(sessions, child.id, "clean")
      yield* finished(child.id, "clean")
      const tool = yield* (yield* AgentListTool).init()

      const result = yield* tool.execute({}, makeCtx(chat.id))

      expect(result.title).toBe("1 subagent")
      expect(result.output).toContain(`- ${child.id} [completed`)
      // Which model a child ran on is the one thing a mixed-model fan-out cannot
      // reconstruct from the titles alone.
      expect(result.output).toContain("test/test-model")
      // 100 + 20 + 0 + 5 + 0, the same five counters the stats command sums.
      expect(result.output).toContain("(125 tokens, 0 tool calls)")
      expect(result.output).toContain("audit the parser")
      expect(result.output).toContain("Read one with task_output({ task_id })")
      expect(result.metadata).toMatchObject({ count: 1, running: 0 })
    }),
  )

  it.instance("puts the most recent first and can narrow to what is still working", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const done = yield* sessions.create({ parentID: chat.id, title: "first pass" })
      yield* finished(done.id, "all clear")
      const busy = yield* sessions.create({ parentID: chat.id, title: "second pass" })
      const held = yield* running(busy.id)
      const tool = yield* (yield* AgentListTool).init()

      const all = yield* tool.execute({}, makeCtx(chat.id))
      expect(all.title).toBe("2 subagents")
      expect(all.output.indexOf(busy.id)).toBeLessThan(all.output.indexOf(done.id))
      expect(all.metadata).toMatchObject({ count: 2, running: 1 })

      const only = yield* tool.execute({ status: "running" }, makeCtx(chat.id))
      expect(only.output).toContain(busy.id)
      expect(only.output).not.toContain(done.id)
      expect(only.metadata).toMatchObject({ count: 1, running: 1 })

      const over = yield* tool.execute({ status: "finished" }, makeCtx(chat.id))
      expect(over.output).toContain(done.id)
      expect(over.output).not.toContain(busy.id)

      held.finish("done now")
    }),
  )

  it.instance("counts a child that ran in the foreground as finished", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      // No job record at all: the registry is process-local and only ever held the
      // background runs, so the transcript is the record of a foreground child.
      const child = yield* sessions.create({ parentID: chat.id, title: "quick look" })
      const tool = yield* (yield* AgentListTool).init()

      const result = yield* tool.execute({ status: "running" }, makeCtx(chat.id))
      expect(result.output).toBe("No subagents are running.")

      const all = yield* tool.execute({}, makeCtx(chat.id))
      expect(all.output).toContain(`- ${child.id} [completed]`)
      // Nothing recorded, so no usage is invented for it.
      expect(all.output).not.toContain("tokens")
    }),
  )
})

describe("task_output", () => {
  it.instance("reads back a finished task with what it cost and how to continue it", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const child = yield* sessions.create({ parentID: chat.id, title: "audit the parser" })
      yield* record(sessions, child.id, "clean")
      yield* finished(child.id, "no problems found", "audit the parser")
      const tool = yield* (yield* TaskOutputTool).init()

      const result = yield* tool.execute({ task_id: child.id }, makeCtx(chat.id))

      expect(result.title).toBe("audit the parser")
      expect(result.output).toContain(`Task ${child.id} completed.`)
      expect(result.output).toContain("no problems found")
      expect(result.output).toContain("<total_tokens>125</total_tokens>")
      expect(result.output).toContain(`task({ task_id: "${child.id}", ... })`)
      expect(result.metadata).toMatchObject({ task_id: child.id, status: "completed", tokens: 125, tool_uses: 0 })
    }),
  )

  it.instance("tells the caller to wait to be notified rather than poll", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const child = yield* sessions.create({ parentID: chat.id, title: "still digging" })
      const held = yield* running(child.id, "still digging")
      const tool = yield* (yield* TaskOutputTool).init()

      const result = yield* tool.execute({ task_id: child.id }, makeCtx(chat.id))

      expect(result.output).toContain(`Task ${child.id} is still running`)
      expect(result.output).toContain("It has not reported anything yet.")
      expect(result.output).toContain("do not poll this tool in a loop")
      expect(result.metadata).toMatchObject({ status: "running" })

      held.finish("done now")
    }),
  )

  it.instance("gives up waiting rather than hanging on a task that keeps going", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const child = yield* sessions.create({ parentID: chat.id, title: "long one" })
      const held = yield* running(child.id)
      const tool = yield* (yield* TaskOutputTool).init()

      const result = yield* tool.execute({ task_id: child.id, wait: true, timeout: 1 }, makeCtx(chat.id))

      expect(result.output).toContain("is still running after 1s")
      expect(result.metadata).toMatchObject({ timedOut: true, status: "running" })

      held.finish("done now")
    }),
  )

  it.instance("falls back to the transcript once the registry has forgotten the job", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const child = yield* sessions.create({ parentID: chat.id, title: "old news" })
      yield* record(sessions, child.id, "what it said last")
      const tool = yield* (yield* TaskOutputTool).init()

      const result = yield* tool.execute({ task_id: child.id }, makeCtx(chat.id))

      expect(result.output).toContain("is no longer running. Its last report:")
      expect(result.output).toContain("what it said last")
      expect(result.output).toContain("<total_tokens>125</total_tokens>")
      expect(result.metadata).toMatchObject({ status: "completed", tokens: 125 })
    }),
  )

  it.instance("reads back the object a child answered with when it left no prose", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const child = yield* sessions.create({ parentID: chat.id, title: "shaped answer" })
      // A required tool choice ends the turn on the tool call, so a structured child has
      // no text part at all -- the object it returned is the whole report.
      yield* sessions.updateMessage({
        id: MessageID.ascending(),
        role: "assistant",
        parentID: MessageID.ascending(),
        sessionID: child.id,
        mode: "general",
        agent: "general",
        cost: 0,
        path: { cwd: "/tmp", root: "/tmp" },
        tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
        modelID: ref.modelID,
        providerID: ref.providerID,
        time: { created: Date.now() },
        finish: "stop",
        structured: { verdict: "clean" },
      } satisfies SessionV1.Assistant)
      const tool = yield* (yield* TaskOutputTool).init()

      const result = yield* tool.execute({ task_id: child.id }, makeCtx(chat.id))

      expect(result.output).toContain('"verdict": "clean"')
      expect(result.output).not.toContain("reported nothing")
    }),
  )

  it.instance("will not read a task another session launched", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const mine = yield* sessions.create({ title: "Mine" })
      const theirs = yield* sessions.create({ title: "Theirs" })
      const notMine = yield* sessions.create({ parentID: theirs.id, title: "somebody else's" })
      const tool = yield* (yield* TaskOutputTool).init()

      // A task id is guessable, so the check is ownership rather than existence.
      const stranger = yield* Effect.exit(tool.execute({ task_id: notMine.id }, makeCtx(mine.id)))
      expect(failure(stranger)).toContain("was not launched by this session")

      const nobody = yield* Effect.exit(tool.execute({ task_id: SessionID.descending() }, makeCtx(mine.id)))
      expect(failure(nobody)).toContain("Unknown task id")
    }),
  )

  it.instance("reaches a whole subtree, not just its own children", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const child = yield* sessions.create({ parentID: chat.id, title: "lead" })
      const grandchild = yield* sessions.create({ parentID: child.id, title: "helper" })
      yield* record(sessions, grandchild.id, "the nested answer")
      const tool = yield* (yield* TaskOutputTool).init()

      const result = yield* tool.execute({ task_id: grandchild.id }, makeCtx(chat.id))
      expect(result.output).toContain("the nested answer")
    }),
  )
})

describe("task_stop", () => {
  it.instance("cancels the prompt as well as the job, and says the work is not lost", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const background = yield* BackgroundJob.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const child = yield* sessions.create({ parentID: chat.id, title: "wrong track" })
      const held = yield* running(child.id, "wrong track")
      const cancelled: string[] = []
      const promptOps = {
        cancel: (id: string) => Effect.sync(() => void cancelled.push(id)),
        resolvePromptParts: () => Effect.succeed([]),
        prompt: () => Effect.die(new Error("not used")),
      } as unknown as TaskPromptOps
      const tool = yield* (yield* TaskStopTool).init()

      const result = yield* tool.execute(
        { task_id: child.id, reason: "wrong file entirely" },
        makeCtx(chat.id, { promptOps }),
      )

      // The job scope owns the fiber, the prompt owns the model request it is blocked
      // on, so stopping one without the other leaves the child mid-turn.
      expect(cancelled).toEqual([child.id])
      expect(result.output).toContain(`Stopped task ${child.id}`)
      expect(result.output).toContain("wrong file entirely")
      expect(result.output).toContain("Anything it already wrote to disk is still there.")
      expect(result.output).toContain(`task({ task_id: "${child.id}", ... })`)
      expect(result.metadata).toMatchObject({ task_id: child.id, status: "cancelled", reason: "wrong file entirely" })
      expect((yield* background.get(child.id))?.status).toBe("cancelled")

      held.finish("too late")
    }),
  )

  it.instance("stops nothing when the task had already finished", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const child = yield* sessions.create({ parentID: chat.id, title: "already done" })
      yield* finished(child.id, "all clear")
      const tool = yield* (yield* TaskStopTool).init()

      const result = yield* tool.execute({ task_id: child.id }, makeCtx(chat.id))

      expect(result.output).toBe(`Task ${child.id} was not running, so nothing was stopped.`)
      expect(result.metadata).toMatchObject({ status: "completed" })
    }),
  )

  it.instance("will not stop a task another session launched", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const mine = yield* sessions.create({ title: "Mine" })
      const theirs = yield* sessions.create({ title: "Theirs" })
      const notMine = yield* sessions.create({ parentID: theirs.id, title: "somebody else's" })
      const held = yield* running(notMine.id)
      const tool = yield* (yield* TaskStopTool).init()

      const exit = yield* Effect.exit(tool.execute({ task_id: notMine.id }, makeCtx(mine.id)))

      expect(failure(exit)).toContain("was not launched by this session")
      const background = yield* BackgroundJob.Service
      expect((yield* background.get(notMine.id))?.status).toBe("running")

      held.finish("untouched")
    }),
  )
})
