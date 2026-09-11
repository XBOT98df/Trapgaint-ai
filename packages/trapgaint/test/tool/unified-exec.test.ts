import { afterEach, describe, expect } from "bun:test"
import path from "path"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { Cause, Effect, Exit } from "effect"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Config } from "@/config/config"
import { Truncate } from "@/tool/truncate"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { UnifiedExecTool } from "../../src/tool/unified-exec"
import { Plugin } from "../../src/plugin"
import { Agent } from "../../src/agent/agent"
import { SessionID, MessageID } from "../../src/session/schema"
import * as Tool from "../../src/tool/tool"
import { disposeAllInstances, TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

type Ask = { permission: string; patterns: readonly string[] }

function context(asks: Ask[] = [], sessionID = "ses_test-unified-exec"): Tool.Context {
  return {
    sessionID: SessionID.make(sessionID),
    messageID: MessageID.make("msg_test"),
    callID: "",
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    ask: (input) => {
      asks.push({ permission: input.permission, patterns: input.patterns })
      return Effect.void
    },
  }
}

afterEach(async () => {
  await disposeAllInstances()
})

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([FSUtil.node, Plugin.node, Truncate.node, Config.node, Agent.node, RuntimeFlags.node]),
  ),
)

const run = Effect.fn("UnifiedExecTest.run")(function* (
  args: Tool.InferParameters<typeof UnifiedExecTool>,
  ctx: Tool.Context = context(),
) {
  const info = yield* UnifiedExecTool
  const tool = yield* info.init()
  return yield* tool.execute(args, ctx)
})

const fail = Effect.fn("UnifiedExecTest.fail")(function* (
  args: Tool.InferParameters<typeof UnifiedExecTool>,
  ctx: Tool.Context = context(),
) {
  const exit = yield* run(args, ctx).pipe(Effect.exit)
  if (Exit.isFailure(exit)) {
    const err = Cause.squash(exit.cause)
    return err instanceof Error ? err : new Error(String(err))
  }
  throw new Error("expected unified_exec to fail")
})

const posix = process.platform !== "win32"

describe("tool.unified_exec", () => {
  it.instance("runs a command that exits inside the yield window", () =>
    Effect.gen(function* () {
      const asks: Ask[] = []
      const result = yield* run({ command: "echo hi" }, context(asks))

      expect(result.output).toContain("hi")
      expect(result.output).toContain("exited with code 0")
      expect(result.metadata.running).toBe(false)
      expect(result.metadata.exit).toBe(0)
      expect(result.metadata.sessions).toBe(0)
      // The persistent shell is gated by the same rules as the one-shot shell.
      expect(asks).toEqual([{ permission: "bash", patterns: ["echo hi"] }])
    }),
  )

  it.instance("keeps a session open, writes to it, and closes it", () =>
    Effect.gen(function* () {
      const started = yield* run({ command: "cat", yieldMs: 150 })
      expect(started.metadata.running).toBe(true)
      const id = started.metadata.sessionID!
      expect(id).toBeTypeOf("string")
      expect(started.output).toContain("still running")

      const talked = yield* run({ sessionID: id, input: "ping", yieldMs: 400 })
      expect(talked.output).toContain("ping")
      expect(talked.metadata.running).toBe(true)

      const closed = yield* run({ sessionID: id, close: true, yieldMs: 0 })
      expect(closed.metadata.closed).toBe(true)
      expect(closed.output).toContain(`Session ${id} closed`)
      expect(closed.metadata.sessions).toBe(0)
    }),
  )

  it.instance("hands over each chunk of output exactly once", () =>
    Effect.gen(function* () {
      if (!posix) return
      // Only the drained payload matters here; the trailing note is not output.
      const payload = (text: string) => text.split("<unified_exec>")[0]!
      const started = yield* run({ command: "printf one; sleep 0.6; printf two", yieldMs: 200 })
      expect(payload(started.output)).toContain("one")
      expect(payload(started.output)).not.toContain("two")
      expect(started.metadata.running).toBe(true)

      const rest = yield* run({ sessionID: started.metadata.sessionID!, yieldMs: 2000 })
      expect(payload(rest.output)).toContain("two")
      expect(payload(rest.output)).not.toContain("one")
      expect(rest.metadata.running).toBe(false)
      expect(rest.metadata.exit).toBe(0)
      expect(rest.metadata.sessions).toBe(0)
    }),
  )

  it.instance("lists what is open", () =>
    Effect.gen(function* () {
      const started = yield* run({ command: "cat", yieldMs: 100 })
      const id = started.metadata.sessionID!

      const list = yield* run({})
      expect(list.output).toContain("sessionID\tstate\tcommand")
      expect(list.output).toContain(id)
      expect(list.output).toContain("running")
      expect(list.metadata.sessions).toBe(1)

      yield* run({ sessionID: id, close: true, yieldMs: 0 })
      expect((yield* run({})).output).toBe("No open sessions.")
    }),
  )

  it.instance("starts in workdir", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const fs = yield* FSUtil.Service
      const sub = path.join(test.directory, "nested")
      yield* fs.writeWithDirs(path.join(sub, "marker.txt"), "inside")

      const result = yield* run({ command: "cat marker.txt", workdir: sub })
      expect(result.output).toContain("inside")
      expect(result.metadata.exit).toBe(0)
    }),
  )

  it.instance("re-checks the session's command before writing to it", () =>
    Effect.gen(function* () {
      const asks: Ask[] = []
      const started = yield* run({ command: "cat", yieldMs: 100 }, context(asks))
      const id = started.metadata.sessionID!
      yield* run({ sessionID: id, input: "x", yieldMs: 100 }, context(asks))
      yield* run({ sessionID: id, close: true, yieldMs: 0 })

      expect(asks).toEqual([
        { permission: "bash", patterns: ["cat"] },
        { permission: "bash", patterns: ["cat"] },
      ])
    }),
  )

  // The session table was one module-global map with no record of who opened what, so
  // any chat session in the process could enumerate, read, write to, and kill the
  // shells another one had started — across project directories, and the bare listing
  // path asks for no permission at all.
  it.instance("keeps sessions private to the chat session that opened them", () =>
    Effect.gen(function* () {
      const mine = context([], "ses_owner")
      const other = context([], "ses_intruder")

      const started = yield* run({ command: "cat", yieldMs: 100 }, mine)
      const id = started.metadata.sessionID!
      expect(started.metadata.running).toBe(true)

      const list = yield* run({}, other)
      expect(list.output).toBe("No open sessions.")
      expect(list.metadata.sessions).toBe(0)

      const denied = yield* fail({ sessionID: id, close: true, yieldMs: 0 }, other)
      expect(denied.message).toContain(`No session "${id}"`)
      // The refusal must not leak the other session's command either.
      expect(denied.message).not.toContain("cat")

      // The owner still has it, alive and unread.
      const still = yield* run({ sessionID: id, yieldMs: 0 }, mine)
      expect(still.metadata.running).toBe(true)
      expect((yield* run({}, mine)).output).toContain(id)
      yield* run({ sessionID: id, close: true, yieldMs: 0 }, mine)
    }),
  )

  it.instance("rejects contradictory and incomplete calls", () =>
    Effect.gen(function* () {
      expect((yield* fail({ command: "echo hi", sessionID: "s1" })).message).toContain("not both")
      expect((yield* fail({ input: "hello" })).message).toContain("needs a `sessionID`")
      expect((yield* fail({ close: true })).message).toContain("needs the `sessionID`")
      expect((yield* fail({ sessionID: "s999", input: "x" })).message).toContain('No session "s999"')
      expect((yield* fail({ command: "echo hi", yieldMs: -5 })).message).toContain("Invalid yieldMs")
    }),
  )

  it.instance("reports a command that cannot start", () =>
    Effect.gen(function* () {
      const result = yield* run({ command: "trapgaint-does-not-exist-xyz" })
      expect(result.metadata.running).toBe(false)
      expect(result.output).toMatch(/not found|recognized|No such file/i)
    }),
  )
})
