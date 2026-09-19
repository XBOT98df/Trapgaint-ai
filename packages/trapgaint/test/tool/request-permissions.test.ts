import { afterEach, describe, expect } from "bun:test"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { PermissionV1 } from "@trapgaint-ai/core/v1/permission"
import { Cause, Effect, Exit } from "effect"
import { Agent } from "@/agent/agent"
import { MessageID, SessionID } from "@/session/schema"
import { RequestPermissionsTool } from "@/tool/request-permissions"
import { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(async () => {
  await disposeAllInstances()
})

const it = testEffect(LayerNode.compile(LayerNode.group([Truncate.node, Agent.node])))

type Ask = Parameters<Tool.Context["ask"]>[0]

/**
 * This tool is nothing but its conversation with `ctx.ask`, so a test answers each ask
 * the way the permission layer would: a grant simply returns, and every refusal arrives
 * as a defect, because `session/tools.ts` pipes `permission.ask` through `Effect.orDie`.
 */
function makeCtx(answer: (ask: Ask, index: number) => Effect.Effect<void> = () => Effect.void) {
  const asks: Ask[] = []
  const titles: string[] = []
  const ctx: Tool.Context = {
    sessionID: SessionID.descending(),
    messageID: MessageID.ascending(),
    agent: "build",
    abort: new AbortController().signal,
    messages: [],
    metadata(input) {
      if (input.title !== undefined) titles.push(input.title)
      return Effect.void
    },
    ask(input) {
      asks.push(input)
      return answer(input, asks.length - 1)
    },
  }
  return { ctx, asks, titles }
}

const rejected = Effect.die(new PermissionV1.RejectedError())
const corrected = Effect.die(new PermissionV1.CorrectedError({ feedback: "use the existing branch" }))
const denied = Effect.die(
  new PermissionV1.DeniedError({ ruleset: [{ permission: "bash", pattern: "git push *", action: "deny" }] }),
)

function failure(exit: Exit.Exit<unknown, unknown>) {
  if (Exit.isSuccess(exit)) return ""
  const error = Cause.squash(exit.cause)
  return error instanceof Error ? error.message : String(error)
}

describe("request_permissions", () => {
  it.instance("asks for what it was told to and reports the grant", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx, asks, titles } = makeCtx()

      const result = yield* tool.execute(
        {
          permissions: [{ permission: "bash", patterns: ["git push *", "npm test"] }],
          reason: "to push the branch this PR needs",
        },
        ctx,
      )

      expect(asks).toHaveLength(1)
      expect(asks[0]?.permission).toBe("bash")
      expect(asks[0]?.patterns).toEqual(["git push *", "npm test"])
      // `always` is the point of the call: without it the grant would cover this ask
      // and stop the next command all over again.
      expect(asks[0]?.always).toEqual(["git push *", "npm test"])
      expect(asks[0]?.metadata).toEqual({ requested: true, reason: "to push the branch this PR needs" })

      expect(result.output).toContain("Granted:\n- bash: git push *, npm test")
      expect(result.output).toContain("only if the user chose the always option")
      expect(result.output).not.toContain("Do not retry")
      expect(result.metadata.granted).toEqual(["bash: git push *, npm test"])
      expect(result.metadata.refused).toEqual([])
      expect(result.metadata.blocked).toEqual([])
      expect(result.metadata.requested).toBe(1)
      expect(result.title).toBe("1/1 granted")
      // Named before the first prompt, so a user sitting on the dialog is not looking
      // at an untitled row.
      expect(titles).toEqual(["bash"])
    }),
  )

  it.instance("treats a plain refusal as an answer, not a failure", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx } = makeCtx(() => rejected)

      const result = yield* tool.execute({ permissions: [{ permission: "bash", patterns: ["git push *"] }] }, ctx)

      expect(result.output).toContain("Not granted, the user declined:\n- bash: git push *")
      expect(result.output).toContain("Do not retry what was refused")
      expect(result.output).not.toContain("Granted:")
      expect(result.metadata.refused).toEqual(["bash: git push *"])
      expect(result.metadata.granted).toEqual([])
      expect(result.title).toBe("0/1 granted")
    }),
  )

  it.instance("carries the user's own words back when they answered with feedback", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx } = makeCtx(() => corrected)

      const result = yield* tool.execute({ permissions: [{ permission: "bash", patterns: ["git push *"] }] }, ctx)

      expect(result.metadata.refused).toEqual(["bash: git push * -- use the existing branch"])
      expect(result.output).toContain("use the existing branch")
    }),
  )

  it.instance("separates what config denies from what the user declined", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx } = makeCtx(() => denied)

      const result = yield* tool.execute({ permissions: [{ permission: "bash", patterns: ["git push *"] }] }, ctx)

      // A config deny is not a prompt the user can say yes to, so it is reported as
      // ungrantable rather than as a decision they made.
      expect(result.output).toContain(
        "configuration denies these and this tool cannot override it:\n- bash: git push *",
      )
      expect(result.metadata.blocked).toEqual(["bash: git push *"])
      expect(result.metadata.refused).toEqual([])
    }),
  )

  it.instance("keeps asking after a refusal, because each entry is its own decision", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx, asks, titles } = makeCtx((_ask, index) => (index === 0 ? rejected : Effect.void))

      const result = yield* tool.execute(
        {
          permissions: [
            { permission: "bash", patterns: ["git push *"] },
            { permission: "edit", patterns: ["src/**"] },
          ],
        },
        ctx,
      )

      expect(asks.map((ask) => ask.permission)).toEqual(["bash", "edit"])
      expect(result.metadata.refused).toEqual(["bash: git push *"])
      expect(result.metadata.granted).toEqual(["edit: src/**"])
      expect(result.title).toBe("1/2 granted")
      expect(result.output).toContain("Granted:")
      expect(result.output).toContain("Not granted, the user declined:")
      expect(titles).toEqual(["bash, edit"])
    }),
  )

  it.instance("asks once per permission, merging what two entries wanted from it", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx, asks } = makeCtx()

      const result = yield* tool.execute(
        {
          permissions: [
            { permission: "bash", patterns: ["git push *"] },
            { permission: "edit", patterns: ["src/**"] },
            { permission: " bash ", patterns: ["npm test", "git push *"] },
          ],
        },
        ctx,
      )

      // Two entries naming one permission would be two prompts for one decision. Order
      // follows the call, and the repeated pattern is not asked for twice.
      expect(asks).toHaveLength(2)
      expect(asks[0]?.patterns).toEqual(["git push *", "npm test"])
      expect(asks[1]?.patterns).toEqual(["src/**"])
      expect(result.metadata.requested).toBe(2)
      expect(result.title).toBe("2/2 granted")
    }),
  )

  it.instance("reads a bare permission as the whole permission", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx, asks } = makeCtx()

      const result = yield* tool.execute({ permissions: [{ permission: "webfetch" }] }, ctx)

      expect(asks[0]?.patterns).toEqual(["*"])
      expect(asks[0]?.always).toEqual(["*"])
      expect(asks[0]?.metadata).toEqual({ requested: true })
      expect(result.metadata.granted).toEqual(["webfetch: *"])
    }),
  )

  it.instance("refuses a call that asks for nothing at all", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx, asks } = makeCtx()

      const exit = yield* Effect.exit(tool.execute({ permissions: [] }, ctx))

      expect(Exit.isFailure(exit)).toBe(true)
      expect(failure(exit)).toContain("at least one permission")
      expect(asks).toHaveLength(0)
    }),
  )

  it.instance("names the mistake when an entry has no permission on it", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx, asks } = makeCtx()

      const exit = yield* Effect.exit(tool.execute({ permissions: [{ permission: "  " }] }, ctx))

      expect(Exit.isFailure(exit)).toBe(true)
      expect(failure(exit)).toContain("needs a permission name")
      expect(asks).toHaveLength(0)
    }),
  )

  it.instance("will not spend the user's attention on twenty prompts at once", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx, asks } = makeCtx()

      const exit = yield* Effect.exit(
        tool.execute({ permissions: Array.from({ length: 11 }, (_, i) => ({ permission: `tool-${i}` })) }, ctx),
      )

      expect(Exit.isFailure(exit)).toBe(true)
      expect(failure(exit)).toContain("at most 10 permissions")
      // Nothing was asked, so a call that overreached costs the user no prompts at all.
      expect(asks).toHaveLength(0)
    }),
  )

  it.instance("tells a caller to use a wildcard rather than enumerate the world", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx, asks } = makeCtx()

      const exit = yield* Effect.exit(
        tool.execute(
          { permissions: [{ permission: "bash", patterns: Array.from({ length: 21 }, (_, i) => `cmd-${i} *`) }] },
          ctx,
        ),
      )

      expect(Exit.isFailure(exit)).toBe(true)
      expect(failure(exit)).toContain("bash lists 21 patterns")
      expect(failure(exit)).toContain("one wildcard that covers them")
      expect(asks).toHaveLength(0)
    }),
  )

  it.instance("does not swallow a failure that was not an answer", () =>
    Effect.gen(function* () {
      const tool = yield* (yield* RequestPermissionsTool).init()
      const { ctx } = makeCtx(() => Effect.die(new Error("the permission service is gone")))

      const exit = yield* Effect.exit(tool.execute({ permissions: [{ permission: "bash" }] }, ctx))

      expect(Exit.isFailure(exit)).toBe(true)
      expect(failure(exit)).toContain("the permission service is gone")
    }),
  )
})
