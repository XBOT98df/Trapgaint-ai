import { afterEach, describe, expect } from "bun:test"
import path from "path"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Global } from "@trapgaint-ai/core/global"
import { Cause, Effect, Exit } from "effect"
import { Agent } from "@/agent/agent"
import { InstanceState } from "@/effect/instance-state"
import { MessageID, SessionID } from "@/session/schema"
import { MemoryTool } from "@/tool/memory"
import { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(async () => {
  await disposeAllInstances()
})

const it = testEffect(LayerNode.compile(LayerNode.group([FSUtil.node, CrossSpawnSpawner.node, Truncate.node, Agent.node])))

/** Memory is keyed by project, and a directory with no VCS is the `global` project —
 *  the one the user's own memories live in. `git: true` gives each test its own. */
const isolated = { git: true } as const

function makeCtx(): Tool.Context<any> {
  return {
    sessionID: SessionID.descending(),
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

/** The tool writes under the real data dir, so the test takes its own directory away
 *  again on the way out rather than leaving a project's worth of notes behind. */
const memory = Effect.gen(function* () {
  const tool = yield* (yield* MemoryTool).init()
  const instance = yield* InstanceState.context
  const fs = yield* FSUtil.Service
  const dir = path.join(Global.Path.data, "memory", instance.project.id)
  yield* Effect.addFinalizer(() => fs.remove(dir, { recursive: true, force: true }).pipe(Effect.ignore))
  return { tool, dir }
})

describe("memory", () => {
  it.instance(
    "an empty store says how to start one",
    () =>
      Effect.gen(function* () {
        const { tool, dir } = yield* memory
        const result = yield* tool.execute({ action: "list" }, makeCtx())

        expect(result.metadata).toMatchObject({ action: "list", files: 0 })
        expect(result.output).toContain(dir)
        expect(result.output).toContain('memory({ action: "write", name, content })')
      }),
    isolated,
  )

  it.instance(
    "writes, reads back, lists and deletes one fact",
    () =>
      Effect.gen(function* () {
        const { tool } = yield* memory
        const ctx = makeCtx()

        const written = yield* tool.execute(
          { action: "write", name: "deploy-runbook.md", content: "Deploys go through the release branch." },
          ctx,
        )
        expect(written.title).toBe("Wrote deploy-runbook.md")
        expect(written.metadata).toMatchObject({ name: "deploy-runbook.md", files: 1 })
        expect(written.output).toContain("MEMORY.md")

        const read = yield* tool.execute({ action: "read", name: "deploy-runbook.md" }, ctx)
        expect(read.output).toBe("Deploys go through the release branch.")

        const listed = yield* tool.execute({ action: "list" }, ctx)
        expect(listed.output).toContain("- deploy-runbook.md")

        const deleted = yield* tool.execute({ action: "delete", name: "deploy-runbook.md" }, ctx)
        expect(deleted.metadata).toMatchObject({ files: 0 })
        // Nothing left and no index: back to the empty store, not a store of zero files.
        expect(yield* tool.execute({ action: "list" }, ctx).pipe(Effect.map((r) => r.output))).toContain(
          "is empty",
        )
      }),
    isolated,
  )

  it.instance(
    "rewriting a fact replaces it instead of adding a second one",
    () =>
      Effect.gen(function* () {
        const { tool } = yield* memory
        const ctx = makeCtx()
        yield* tool.execute({ action: "write", name: "pref.md", content: "first" }, ctx)
        const again = yield* tool.execute({ action: "write", name: "pref.md", content: "second" }, ctx)

        expect(again.title).toBe("Updated pref.md")
        expect(again.metadata).toMatchObject({ files: 1 })
        expect((yield* tool.execute({ action: "read", name: "pref.md" }, ctx)).output).toBe("second")
      }),
    isolated,
  )

  it.instance(
    "shows the index itself, since that is what a future session reads first",
    () =>
      Effect.gen(function* () {
        const { tool } = yield* memory
        const ctx = makeCtx()
        yield* tool.execute({ action: "write", name: "MEMORY.md", content: "- [Runbook](runbook.md) — how we ship" }, ctx)

        const listed = yield* tool.execute({ action: "list" }, ctx)
        expect(listed.output).toContain("MEMORY.md:")
        expect(listed.output).toContain("- [Runbook](runbook.md) — how we ship")
        // The index is not one of the facts it indexes.
        expect(listed.metadata).toMatchObject({ files: 0 })
      }),
    isolated,
  )

  it.instance(
    "a name cannot walk out of the memory directory",
    () =>
      Effect.gen(function* () {
        const { tool, dir } = yield* memory
        const fs = yield* FSUtil.Service
        const ctx = makeCtx()

        const written = yield* tool.execute(
          { action: "write", name: "../../escaped", content: "nope" },
          ctx,
        )
        expect(written.metadata).toMatchObject({ name: "escaped.md" })
        expect(yield* fs.isFile(path.join(dir, "escaped.md"))).toBe(true)
      }),
    isolated,
  )

  // The permission ask used to be built from the raw `name`, but the write lands on
  // sanitize(name). So "notes", "./sub/notes.md" and "../../notes" all touch notes.md
  // while handing the ruleset three different patterns: a rule naming one spelling
  // silently missed the others, in both directions, and the prompt showed the user a name
  // that was not the file about to change.
  it.instance(
    "asks about the file it will actually touch, not the name as typed",
    () =>
      Effect.gen(function* () {
        const { tool } = yield* memory
        const asked: { patterns?: readonly string[]; metadata?: Record<string, unknown> }[] = []
        const ctx: Tool.Context<any> = {
          ...makeCtx(),
          ask(input) {
            asked.push(input as (typeof asked)[number])
            return Effect.void
          },
        }

        yield* tool.execute({ action: "write", name: "./sub/notes", content: "hi" }, ctx)
        expect(asked[0]?.patterns).toContain("write:notes.md")
        expect(asked[0]?.metadata).toMatchObject({ name: "notes.md" })

        yield* tool.execute({ action: "read", name: "../../notes.md" }, ctx)
        expect(asked[1]?.patterns).toContain("read:notes.md")
      }),
    isolated,
  )

  it.instance(
    "refuses the calls it cannot carry out, and says what is missing",
    () =>
      Effect.gen(function* () {
        const { tool } = yield* memory
        const ctx = makeCtx()

        const noContent = yield* Effect.exit(tool.execute({ action: "write", name: "a.md" }, ctx))
        expect(Exit.isFailure(noContent)).toBe(true)
        if (Exit.isFailure(noContent))
          expect((Cause.squash(noContent.cause) as Error).message).toContain('needs "content"')

        const noName = yield* Effect.exit(tool.execute({ action: "read" }, ctx))
        expect(Exit.isFailure(noName)).toBe(true)
        if (Exit.isFailure(noName)) expect((Cause.squash(noName.cause) as Error).message).toContain("needs a name")

        const missing = yield* Effect.exit(tool.execute({ action: "read", name: "nope.md" }, ctx))
        expect(Exit.isFailure(missing)).toBe(true)
        if (Exit.isFailure(missing))
          expect((Cause.squash(missing.cause) as Error).message).toContain("No memory named nope.md")

        const tooBig = yield* Effect.exit(
          tool.execute({ action: "write", name: "big.md", content: "x".repeat(64 * 1024 + 1) }, ctx),
        )
        expect(Exit.isFailure(tooBig)).toBe(true)
        if (Exit.isFailure(tooBig)) expect((Cause.squash(tooBig.cause) as Error).message).toContain("capped at")
      }),
    isolated,
  )
})
