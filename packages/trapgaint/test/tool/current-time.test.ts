import { afterEach, describe, expect } from "bun:test"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { Cause, Effect, Exit } from "effect"
import { Agent } from "@/agent/agent"
import { CurrentTimeTool } from "@/tool/current-time"
import { MessageID, SessionID } from "@/session/schema"
import { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(async () => {
  await disposeAllInstances()
})

const it = testEffect(LayerNode.compile(LayerNode.group([Truncate.node, Agent.node])))

/** The tool only reads `messages[0].info.time.created`, so a session of a given age is
 *  one message with that timestamp — the rest of a message is not part of the answer. */
function makeCtx(startedAt?: number): Tool.Context {
  return {
    sessionID: SessionID.descending(),
    messageID: MessageID.ascending(),
    agent: "build",
    abort: new AbortController().signal,
    messages:
      startedAt === undefined
        ? []
        : ([{ info: { time: { created: startedAt } }, parts: [] }] as unknown as Tool.Context["messages"]),
    metadata() {
      return Effect.void
    },
    ask() {
      return Effect.void
    },
  }
}

describe("current_time", () => {
  it.instance("reports local time, UTC and an ISO stamp", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* CurrentTimeTool).init()
      const before = Date.now()
      const result = yield* tool.execute({}, makeCtx())
      const after = Date.now()

      expect(result.output).toContain("Local: ")
      expect(result.output).toContain("UTC: ")
      expect(result.output).toContain("ISO 8601: ")
      // No first message means no session to measure, and the line is left out
      // rather than guessed at.
      expect(result.output).not.toContain("This session started")

      const metadata = result.metadata as Record<string, unknown>
      const iso = Date.parse(metadata.iso as string)
      expect(iso).toBeGreaterThanOrEqual(before)
      expect(iso).toBeLessThanOrEqual(after)
      expect(metadata.epoch).toBe(Math.floor(iso / 1000))
      expect(metadata.timezone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone)
      expect(metadata.requested).toBeUndefined()
      expect(metadata.elapsed).toBeUndefined()
      expect(result.title).toBeTruthy()
    }),
  )

  it.instance("adds the asked-for zone and how long the session has run", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* CurrentTimeTool).init()
      const started = Date.now() - 2 * 60 * 60 * 1000 - 14 * 60 * 1000
      const result = yield* tool.execute({ timezone: "Asia/Kolkata" }, makeCtx(started))

      expect(result.output).toContain("Asia/Kolkata: ")
      expect(result.output).toContain("This session started 2h 14m ago")

      const metadata = result.metadata as Record<string, unknown>
      expect(metadata.requested).toBe("Asia/Kolkata")
      expect(metadata.elapsed as number).toBeGreaterThanOrEqual(2 * 60 * 60 * 1000)
    }),
  )

  it.instance("does not repeat a zone it already printed", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* CurrentTimeTool).init()
      const result = yield* tool.execute({ timezone: "UTC" }, makeCtx())

      expect(result.output).toContain("UTC: ")
      expect(result.output.match(/^UTC: /gm)).toHaveLength(1)
    }),
  )

  it.instance("names the mistake when the zone is not a zone", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* CurrentTimeTool).init()
      const exit = yield* Effect.exit(tool.execute({ timezone: "Mars/Olympus_Mons" }, makeCtx()))

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        const error = Cause.squash(exit.cause) as Error
        expect(error.message).toContain("Unknown timezone: Mars/Olympus_Mons")
        expect(error.message).toContain("America/New_York")
      }
    }),
  )
})
