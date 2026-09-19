import { describe, expect } from "bun:test"
import path from "path"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { ProjectV2 } from "@trapgaint-ai/core/project"
import { Effect } from "effect"
import { InstanceRef } from "@/effect/instance-ref"
import { Engine } from "@/workflow/engine"
import { Journal } from "@/workflow/journal"
import { Meta } from "@/workflow/meta"
import { Prelude } from "@/workflow/prelude"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(FSUtil.node))

/** Only `project.id` reaches the journal, which puts a run directory under it. */
const directory = path.join(process.cwd(), "workflow-engine-test")
const instance = {
  directory,
  worktree: directory,
  project: { id: ProjectV2.ID.global, worktree: directory, time: { created: 0, updated: 0 }, sandboxes: [] },
}

const HEAD = "export const meta = { name: 'test', description: 'A test workflow' }\n"

type Options = {
  /** What the fake spawn reports. Defaults to the label, so a result is traceable. */
  readonly reply?: (request: Engine.Request, index: number) => Engine.Spawned
  /** Hold each agent open long enough that anything running beside it is observable. */
  readonly slow?: boolean
  readonly args?: unknown
  readonly budget?: number
  readonly allow?: Engine.Allow
  readonly resume?: Journal.Restored
  readonly abort?: AbortSignal
  readonly nested?: Engine.Options["nested"]
}

/**
 * Runs a script against a fake spawn, and reports what the engine did with it: the requests
 * it built, the events it published, and how many agents were ever in flight at once.
 */
const running = (body: string, options: Options = {}) =>
  Effect.gen(function* () {
    const script = HEAD + body
    const parsed = Meta.parse(script)
    if (!parsed.ok) return yield* Effect.die(new Error(parsed.message))
    const calls: Engine.Request[] = []
    const events: Engine.Event[] = []
    let inFlight = 0
    let peak = 0

    const spawn: Engine.Spawn = (request, index) =>
      Effect.gen(function* () {
        calls.push(request)
        inFlight += 1
        peak = Math.max(peak, inFlight)
        if (options.slow) yield* Effect.sleep("15 millis")
        inFlight -= 1
        return options.reply?.(request, index) ?? { ok: true, value: request.label }
      })

    const outcome = yield* Engine.run({
      script,
      code: parsed.code,
      meta: parsed.meta,
      spawn,
      onEvent: (event) =>
        Effect.sync(() => {
          events.push(event)
        }),
      ...(options.args === undefined ? {} : { args: options.args }),
      ...(options.budget === undefined ? {} : { budget: options.budget }),
      ...(options.allow ? { allow: options.allow } : {}),
      ...(options.resume ? { resume: options.resume } : {}),
      ...(options.abort ? { abort: options.abort } : {}),
      ...(options.nested ? { nested: options.nested } : {}),
    })
    return { outcome, calls, events, peak, script }
  })

const prompts = (calls: ReadonlyArray<Engine.Request>) => calls.map((call) => call.prompt)
const provided = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.provideService(InstanceRef, instance))

describe("workflow engine", () => {
  it.live("hands the calls back so a parallel fan-out actually fans out", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          "const results = await parallel([1, 2, 3, 4, 5].map((n) => () => agent('Do ' + n)))\nreturn results",
          { slow: true },
        )
        expect(run.outcome.ok).toBe(true)
        expect(run.peak).toBe(5)
        expect(run.outcome.agents).toBe(5)
        expect(run.outcome.value).toEqual(["Do 1", "Do 2", "Do 3", "Do 4", "Do 5"])
      }),
    ),
  )

  it.live("serialises a thunk that awaits its agent instead of returning it", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          [
            "const results = await parallel([1, 2, 3].map((n) => async () => {",
            "  const answer = await agent('Do ' + n)",
            "  return answer.length",
            "}))",
            "return results",
          ].join("\n"),
          { slow: true },
        )
        expect(run.outcome.ok).toBe(true)
        expect(run.peak).toBe(1)
        expect(run.outcome.value).toEqual([4, 4, 4])
      }),
    ),
  )

  it.live("caps how many run at once without dropping any of them", () =>
    provided(
      Effect.gen(function* () {
        const wide = Engine.CONCURRENCY + 4
        const items = Array.from({ length: wide }, (_value, index) => index).join(", ")
        const run = yield* running(
          `const results = await parallel([${items}].map((n) => () => agent('Do ' + n)))\nreturn results.length`,
          { slow: true },
        )
        expect(run.outcome.ok).toBe(true)
        expect(run.outcome.value).toBe(wide)
        expect(run.calls).toHaveLength(wide)
        expect(run.peak).toBe(Engine.CONCURRENCY)
      }),
    ),
  )

  it.live("puts a barrier between pipeline stages", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          [
            "const out = await pipeline([1, 2, 3],",
            "  (n) => agent('first ' + n),",
            "  (previous, n, index) => agent('second ' + n + ' after ' + previous + ' at ' + index))",
            "return out",
          ].join("\n"),
          { slow: true },
        )
        expect(run.outcome.ok).toBe(true)
        expect(prompts(run.calls).map((prompt) => prompt.split(" ")[0])).toEqual([
          "first",
          "first",
          "first",
          "second",
          "second",
          "second",
        ])
        expect(run.outcome.value).toEqual([
          "second 1 after first 1 at 0",
          "second 2 after first 2 at 1",
          "second 3 after first 3 at 2",
        ])
      }),
    ),
  )

  it.live("resolves a failed agent to null and keeps the run", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running("const results = await parallel([() => agent('one'), () => agent('two')])\nreturn results", {
          reply: (request) =>
            request.prompt === "one"
              ? { ok: false, value: null, message: "the model gave up" }
              : { ok: true, value: "fine" },
        })
        expect(run.outcome.ok).toBe(true)
        expect(run.outcome.value).toEqual([null, "fine"])
        expect(run.outcome.failed).toBe(1)
        expect(run.outcome.problems).toEqual(["one: the model gave up"])
        expect(run.events.filter((event) => event.type === "agent" && event.state === "failed")).toHaveLength(1)
      }),
    ),
  )

  it.live("carries a failed agent into the next stage as null rather than dropping the item", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          [
            "const out = await pipeline([1, 2, 3],",
            "  (n) => n === 2 ? agent('reject ' + n) : agent('one ' + n),",
            "  (previous, n) => agent('two ' + n + ' saw ' + previous))",
            "return out",
          ].join("\n"),
          {
            reply: (request) =>
              request.prompt.startsWith("reject")
                ? { ok: false, value: null, message: "no" }
                : { ok: true, value: request.prompt },
          },
        )
        expect(run.outcome.ok).toBe(true)
        expect(run.outcome.value).toEqual(["two 1 saw one 1", "two 2 saw null", "two 3 saw one 3"])
        expect(run.outcome.failed).toBe(1)
      }),
    ),
  )

  it.live("fails the whole run when a stage throws, rather than dropping that item", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          [
            "const out = await pipeline([1, 2, 3],",
            "  (n) => { if (n === 2) throw new Error('this item is not worth an agent'); return agent('one ' + n) },",
            "  (previous, n) => agent('two ' + n))",
            "return out",
          ].join("\n"),
        )
        expect(run.outcome.ok).toBe(false)
        expect(run.outcome.message).toContain("this item is not worth an agent")
        expect(run.outcome.fatal).toEqual([])
      }),
    ),
  )

  it.live("fails a run whose script swallowed an authoring mistake", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running("const results = await parallel([() => agent('one', { labell: 'typo' })])\nreturn results")
        // `parallel` turns the refusal into null, so the script itself "succeeded".
        expect(run.outcome.value).toEqual([null])
        expect(run.outcome.ok).toBe(false)
        expect(run.outcome.message).toContain("used the workflow API incorrectly")
        expect(run.outcome.fatal).toEqual([
          `agent() does not take \`labell\`. Supported options: ${Engine.OPTION_KEYS.join(", ")}.`,
        ])
        expect(run.calls).toEqual([])
      }),
    ),
  )

  it.live("refuses each option this session does not offer, by name", () =>
    provided(
      Effect.gen(function* () {
        const cases = {
          schema: "agent('one', { schema: { type: 'object' } })",
          model: "agent('one', { model: 'fast' })",
          effort: "agent('one', { effort: 'max' })",
        }
        for (const [option, call] of Object.entries(cases)) {
          const run = yield* running(`const results = await parallel([() => ${call}])\nreturn results`, {
            allow: { schema: false, model: false, effort: false },
          })
          expect(run.outcome.ok, option).toBe(false)
          expect(run.outcome.fatal[0], option).toBe(`agent() option \`${option}\` is not available in this session.`)
        }
      }),
    ),
  )

  it.live("refuses an agent in its own worktree, and says what to do instead", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running("const r = await parallel([() => agent('one', { isolation: 'worktree' })])\nreturn r")
        expect(run.outcome.ok).toBe(false)
        expect(run.outcome.fatal[0]).toContain("cannot run an agent in its own git worktree")
      }),
    ),
  )

  it.live("labels an unlabelled agent by its first line, shortened", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          [
            "const first = await agent('\\n  Review the diff  \\nand say why')",
            "const second = await agent('x'.repeat(80))",
            "const third = await agent('one', { label: 'named' })",
            "return [first, second, third]",
          ].join("\n"),
        )
        expect(run.outcome.ok).toBe(true)
        expect(run.calls.map((call) => call.label)).toEqual([
          "Review the diff",
          `${"x".repeat(57)}...`,
          "named",
        ])
        expect(run.calls[1].label).toHaveLength(60)
      }),
    ),
  )

  it.live("groups later agents under the current phase, and lets one name its own", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          [
            "phase('Review')",
            "log('2 files to cover')",
            "const first = await agent('one')",
            "const second = await agent('two', { phase: 'Verify' })",
            "return [first, second]",
          ].join("\n"),
        )
        expect(run.outcome.ok).toBe(true)
        expect(run.calls.map((call) => call.phase)).toEqual(["Review", "Verify"])
        expect(run.outcome.notes).toEqual([
          { type: "note", kind: "phase", text: "Review" },
          { type: "note", kind: "log", text: "2 files to cover" },
        ])
        expect(run.events).toEqual([
          { type: "phase", title: "Review" },
          { type: "log", text: "2 files to cover" },
          { type: "agent", index: 0, label: "one", phase: "Review", state: "running" },
          { type: "agent", index: 0, label: "one", phase: "Review", state: "done" },
          { type: "agent", index: 1, label: "two", phase: "Verify", state: "running" },
          { type: "agent", index: 1, label: "two", phase: "Verify", state: "done" },
        ])
      }),
    ),
  )

  it.live("reports the ceiling, what was spent, and what is left", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          [
            "const total = budget.total",
            "const before = await budget.remaining()",
            "await agent('one')",
            "return { total, before, spent: await budget.spent(), left: await budget.remaining() }",
          ].join("\n"),
          { budget: 1000, reply: () => ({ ok: true, value: "done", tokens: 250 }) },
        )
        expect(run.outcome.ok).toBe(true)
        expect(run.outcome.value).toEqual({ total: 1000, before: 1000, spent: 250, left: 750 })
        expect(run.outcome.tokens).toBe(250)
      }),
    ),
  )

  it.live("reads as unbounded when the call set no ceiling", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running("return { total: budget.total, left: await budget.remaining() }")
        expect(run.outcome.value).toEqual({ total: null, left: Number.MAX_SAFE_INTEGER })
      }),
    ),
  )

  it.live("refuses further agents once the ceiling is spent, without calling it a mistake", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          "const first = await agent('one')\nconst second = await agent('two')\nreturn [first, second]",
          { budget: 100, reply: () => ({ ok: true, value: "done", tokens: 500 }) },
        )
        expect(run.outcome.ok).toBe(false)
        expect(run.outcome.message).toContain("The token budget for this workflow (100) is spent")
        expect(run.outcome.fatal).toEqual([])
        expect(prompts(run.calls)).toEqual(["one"])
        expect(run.outcome.tokens).toBe(500)
      }),
    ),
  )

  it.live("hands args through verbatim, as data rather than as syntax", () =>
    provided(
      Effect.gen(function* () {
        const args = {
          files: ["a.ts", "b.ts"],
          hostile: "`${1 + 1}` and \"quotes\" and </script> and \u2028\u2029 and \\n",
          nested: { deep: [1, -2, true, null] },
        }
        const run = yield* running("return args", { args })
        expect(run.outcome.ok).toBe(true)
        expect(run.outcome.value).toEqual(args)
      }),
    ),
  )

  it.live("shows args as undefined when the call passed none", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running("return { seen: args === undefined }")
        expect(run.outcome.value).toEqual({ seen: true })
      }),
    ),
  )

  it.live("refuses a batch wider than one call may take, by name and by count", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running(
          [
            "const items = []",
            `for (let index = 0; index <= ${Prelude.MAX_ITEMS}; index++) items.push(index)`,
            "await parallel(items)",
            "return 'unreachable'",
          ].join("\n"),
        )
        expect(run.outcome.ok).toBe(false)
        expect(run.outcome.message).toContain(
          `parallel(thunks) accepts at most ${Prelude.MAX_ITEMS} items, got ${Prelude.MAX_ITEMS + 1}.`,
        )
        expect(run.calls).toEqual([])
      }),
    ),
  )

  it.live("keeps what the script wrote to the console", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running("console.log('scouted 3 files')\nreturn 1")
        expect(run.outcome.logs).toEqual(["scouted 3 files"])
      }),
    ),
  )

  it.live("replays every unchanged call, and spawns nothing the second time", () =>
    provided(
      Effect.gen(function* () {
        const body = "const first = await agent('one')\nconst second = await agent('two')\nreturn [first, second]"
        const first = yield* running(body, { reply: (request) => ({ ok: true, value: `saw ${request.prompt}`, tokens: 10 }) })
        expect(first.outcome.ok).toBe(true)
        const resume = yield* Journal.restore(first.outcome.run)
        const again = yield* running(body, { resume })
        expect(again.outcome.ok).toBe(true)
        expect(again.outcome.value).toEqual(["saw one", "saw two"])
        expect(again.outcome.replayed).toBe(2)
        expect(again.calls).toEqual([])
        expect(again.outcome.tokens).toBe(0)
        expect(again.events.map((event) => event.type === "agent" && event.state)).toEqual(["cached", "cached"])
      }),
    ),
  )

  it.live("runs the first changed call live, and leaves the ones before it replayed", () =>
    provided(
      Effect.gen(function* () {
        const before = "const a = await agent('one')\nconst b = await agent('two')\nreturn [a, b]"
        const after = "const a = await agent('one')\nconst b = await agent('two, but rewritten')\nreturn [a, b]"
        const original = yield* running(before, { reply: (request) => ({ ok: true, value: `saw ${request.prompt}` }) })
        const resume = yield* Journal.restore(original.outcome.run)
        const again = yield* running(after, { resume, reply: () => ({ ok: true, value: "ran live" }) })
        expect(again.outcome.replayed).toBe(1)
        expect(prompts(again.calls)).toEqual(["two, but rewritten"])
        expect(again.outcome.value).toEqual(["saw one", "ran live"])
      }),
    ),
  )

  it.live("re-runs a call that failed rather than replaying its failure", () =>
    provided(
      Effect.gen(function* () {
        const body = "return await agent('flaky')"
        const first = yield* running(body, { reply: () => ({ ok: false, value: null, message: "overloaded" }) })
        expect(first.outcome.failed).toBe(1)
        const resume = yield* Journal.restore(first.outcome.run)
        const again = yield* running(body, { resume, reply: () => ({ ok: true, value: "worked this time" }) })
        expect(again.outcome.replayed).toBe(0)
        expect(prompts(again.calls)).toEqual(["flaky"])
        expect(again.outcome.value).toBe("worked this time")
      }),
    ),
  )

  it.live("leaves the script it ran, the calls it made, and a summary of both", () =>
    provided(
      Effect.gen(function* () {
        const fs = yield* FSUtil.Service
        const run = yield* running("phase('Review')\nreturn await agent('one')", {
          reply: () => ({ ok: true, value: "done", tokens: 42 }),
        })
        expect(yield* fs.readFileStringSafe(path.join(run.outcome.dir, Journal.SCRIPT))).toBe(run.script)
        const summary = yield* fs.readFileStringSafe(path.join(run.outcome.dir, "run.json"))
        expect(JSON.parse(summary ?? "null")).toMatchObject({
          id: run.outcome.run,
          name: "test",
          ok: true,
          agents: 1,
          replayed: 0,
          failed: 0,
          tokens: 42,
        })
        const journal = yield* fs.readFileStringSafe(path.join(run.outcome.dir, "journal.jsonl"))
        expect((journal ?? "").split("\n").map((line) => JSON.parse(line))).toEqual([
          { type: "note", kind: "phase", text: "Review" },
          { type: "agent", key: expect.any(String), label: "one", phase: "Review", ok: true, value: "done" },
        ])
      }),
    ),
  )

  it.live("runs a saved workflow inline as one step, and counts what it spent", () =>
    provided(
      Effect.gen(function* () {
        const asked: unknown[] = []
        const run = yield* running("const inner = await workflow('inner', { depth: 1 })\nreturn inner", {
          nested: (input) =>
            Effect.sync(() => {
              asked.push(input)
              return { ok: true, value: { from: "inner" }, tokens: 700 }
            }),
        })
        expect(run.outcome.ok).toBe(true)
        expect(run.outcome.value).toEqual({ from: "inner" })
        expect(run.outcome.agents).toBe(1)
        expect(run.outcome.tokens).toBe(700)
        expect(asked).toEqual([{ name: "inner", args: { depth: 1 } }])
      }),
    ),
  )

  it.live("takes a script path as well as a saved name", () =>
    provided(
      Effect.gen(function* () {
        const asked: unknown[] = []
        const run = yield* running("return await workflow({ scriptPath: 'workflow/inner.ts' })", {
          nested: (input) =>
            Effect.sync(() => {
              asked.push(input)
              return { ok: true, value: 1 }
            }),
        })
        expect(run.outcome.ok).toBe(true)
        expect(asked).toEqual([{ scriptPath: "workflow/inner.ts", args: undefined }])
      }),
    ),
  )

  it.live("refuses a workflow reference that names nothing", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running("return await workflow(42)", {
          nested: () => Effect.sync(() => ({ ok: true, value: 1 })),
        })
        expect(run.outcome.ok).toBe(false)
        expect(run.outcome.message).toContain("takes a saved workflow name")
      }),
    ),
  )

  it.live("refuses workflow() from a run that is itself nested", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running("return await workflow('inner')")
        expect(run.outcome.ok).toBe(false)
        expect(run.outcome.message).toContain("cannot be nested more than one level deep")
      }),
    ),
  )

  it.live("fails the run when the nested workflow fails, and says why", () =>
    provided(
      Effect.gen(function* () {
        const run = yield* running("return await workflow('inner')", {
          nested: () => Effect.sync(() => ({ ok: false, value: null, message: "the inner script threw" })),
        })
        expect(run.outcome.ok).toBe(false)
        expect(run.outcome.message).toContain("the inner script threw")
        expect(run.outcome.failed).toBe(1)
      }),
    ),
  )

  it.live("points a runtime error at the author's own line, not at the prelude's", () =>
    provided(
      Effect.gen(function* () {
        const first = yield* running("nope()")
        expect(first.outcome.ok).toBe(false)
        expect(first.outcome.message).toContain("(line 2,")
        // Deeper in, and past a blank line: the interpreter transpiles before it parses, and
        // that step drops blank lines, so line 5 of this script is reported as line 4. The
        // prelude itself adds nothing on top of that, which is what this pins.
        const later = yield* running(["const one = 1", "const two = 2", "", "nope(one, two)"].join("\n"))
        expect(later.outcome.ok).toBe(false)
        expect(later.outcome.message).toContain("(line 4,")
      }),
    ),
  )

  it.live("stops a run whose caller cancelled it", () =>
    provided(
      Effect.gen(function* () {
        const controller = new AbortController()
        controller.abort()
        const run = yield* running("return await agent('one')", { abort: controller.signal, slow: true })
        expect(run.outcome.ok).toBe(false)
        expect(run.outcome.message).toContain("cancelled")
      }),
    ),
  )
})
