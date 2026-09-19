import { describe, expect } from "bun:test"
import { Cause, Effect, Exit, Fiber, Schema } from "effect"
import * as TestClock from "effect/testing/TestClock"
import * as TestConsole from "effect/testing/TestConsole"
import { SystemContext } from "@trapgaint-ai/core/system-context"
import { it } from "../lib/effect"

const key = SystemContext.Key.make
const stringContext = (input: {
  key: string
  value: string | SystemContext.Unavailable
  baseline?: (value: string) => string
  update?: (previous: string, current: string) => string
  removed?: (value: string) => string
}) =>
  SystemContext.make({
    key: key(input.key),
    codec: Schema.toCodecJson(Schema.String),
    load: Effect.succeed(input.value),
    baseline: input.baseline ?? String,
    update: input.update ?? ((_previous, current) => current),
    removed: input.removed,
  })

function withEnv<A, E, R>(vars: Record<string, string | undefined>, effect: () => Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = Object.fromEntries(Object.keys(vars).map((name) => [name, process.env[name]]))
      Object.entries(vars).forEach(([name, value]) => {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      })
      return previous
    }),
    effect,
    (previous) =>
      Effect.sync(() =>
        Object.entries(previous).forEach(([name, value]) => {
          if (value === undefined) delete process.env[name]
          else process.env[name] = value
        }),
      ),
  )
}

describe("SystemContext", () => {
  it.effect("stores the canonical JSON encoding of the loaded value", () =>
    Effect.gen(function* () {
      const context = SystemContext.make({
        key: key("core/date"),
        codec: Schema.toCodecJson(Schema.DateFromString),
        load: Effect.succeed(new Date("2026-06-03T12:00:00.000Z")),
        baseline: (date) => date.toISOString(),
        update: (_previous, date) => date.toISOString(),
        removed: () => "Date removed",
      })

      expect((yield* SystemContext.initialize(context)).snapshot["core/date"].value).toBe("2026-06-03T12:00:00.000Z")
    }),
  )

  it.effect("loads once and initializes a baseline with a structured snapshot", () =>
    Effect.gen(function* () {
      let loads = 0
      const context = SystemContext.combine([
        SystemContext.make({
          key: key("core/date"),
          codec: Schema.toCodecJson(Schema.String),
          load: Effect.sync(() => {
            loads++
            return "2026-06-03"
          }),
          baseline: (date) => `Today's date is ${date}.`,
          update: (previous, current) => `The date changed from ${previous} to ${current}.`,
          removed: () => "The date was removed.",
        }),
        stringContext({ key: "core/location", value: "/repo", baseline: (value) => `Directory: ${value}` }),
      ])

      expect(yield* SystemContext.initialize(context)).toEqual({
        baseline: "Today's date is 2026-06-03.\n\nDirectory: /repo",
        snapshot: {
          "core/date": { value: "2026-06-03", removed: "The date was removed." },
          "core/location": { value: "/repo" },
        },
      })
      expect(loads).toBe(1)
    }),
  )

  it.effect("renders updates only after a structured value changes", () =>
    Effect.gen(function* () {
      const previous = {
        "core/date": { value: "2026-06-03", removed: "The date was removed." },
        "core/location": { value: "/repo", removed: "Removed: /repo" },
      }
      const changed = SystemContext.combine([
        stringContext({
          key: "core/date",
          value: "2026-06-04",
          update: (before, current) => `The date changed from ${before} to ${current}.`,
          removed: () => "The date was removed.",
        }),
        stringContext({ key: "core/location", value: "/repo" }),
      ])

      expect(yield* SystemContext.reconcile(changed, previous)).toEqual({
        _tag: "Updated",
        text: "The date changed from 2026-06-03 to 2026-06-04.",
        snapshot: {
          "core/date": { value: "2026-06-04", removed: "The date was removed." },
          "core/location": { value: "/repo", removed: "Removed: /repo" },
        },
      })

      expect(
        yield* SystemContext.reconcile(
          SystemContext.combine([
            stringContext({ key: "core/date", value: "2026-06-03", removed: () => "The date was removed." }),
            stringContext({ key: "core/location", value: "/repo" }),
          ]),
          previous,
        ),
      ).toEqual({ _tag: "Unchanged" })
    }),
  )

  it.effect("uses the baseline for a newly added source", () =>
    Effect.gen(function* () {
      const context = stringContext({
        key: "core/skills",
        value: "effect",
        baseline: (skill) => `Available skill: ${skill}`,
      })

      expect(yield* SystemContext.reconcile(context, {})).toEqual({
        _tag: "Updated",
        text: "Available skill: effect",
        snapshot: { "core/skills": { value: "effect" } },
      })
    }),
  )

  it.effect("retains admitted snapshots while a source is temporarily unavailable", () =>
    Effect.gen(function* () {
      const previous = { "core/remote": { value: "instructions", removed: "Instructions removed" } }
      const context = stringContext({ key: "core/remote", value: SystemContext.unavailable })

      expect(yield* SystemContext.reconcile(context, previous)).toEqual({ _tag: "Unchanged" })
      expect(yield* SystemContext.replace(context, previous)).toEqual({ _tag: "ReplacementBlocked" })
      expect(yield* SystemContext.replace(context, {})).toMatchObject({ _tag: "ReplacementReady" })
    }),
  )

  it.effect("renders nothing when a replacement is already blocked", () =>
    Effect.gen(function* () {
      let renders = 0
      const context = SystemContext.combine([
        stringContext({ key: "core/remote", value: SystemContext.unavailable }),
        SystemContext.make({
          key: key("core/location"),
          codec: Schema.toCodecJson(Schema.String),
          load: Effect.succeed("/repo"),
          baseline: (value) => {
            renders++
            return `Directory: ${value}`
          },
          update: (_previous, current) => current,
        }),
      ])

      expect(
        yield* SystemContext.replace(context, { "core/remote": { value: "instructions", removed: "Removed" } }),
      ).toEqual({ _tag: "ReplacementBlocked" })
      // The healthy source is never rendered: a blocked replacement discards the
      // baseline, so rendering it would cost one encode per source for nothing.
      expect(renders).toBe(0)
    }),
  )

  it.effect("blocks initialization while a source is unavailable", () =>
    Effect.gen(function* () {
      const exit = yield* SystemContext.initialize(
        stringContext({ key: "core/remote", value: SystemContext.unavailable }),
      ).pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit))
        expect(Cause.squash(exit.cause)).toEqual(
          new SystemContext.InitializationBlocked({ keys: [key("core/remote")] }),
        )
    }),
  )

  it.effect("emits the previously stored removal message", () =>
    Effect.gen(function* () {
      expect(
        yield* SystemContext.reconcile(SystemContext.empty, {
          "core/instructions": { value: "contents", removed: "Instructions removed; stop applying them." },
        }),
      ).toEqual({
        _tag: "Updated",
        text: "Instructions removed; stop applying them.",
        snapshot: {},
      })
    }),
  )

  it.effect("requests replacement when a source without removal text disappears", () =>
    Effect.gen(function* () {
      expect(
        yield* SystemContext.reconcile(SystemContext.empty, { "core/date": { value: "2026-06-04" } }),
      ).toMatchObject({
        _tag: "ReplacementReady",
      })
    }),
  )

  it.effect("renders multiple removals in stable key order", () =>
    Effect.gen(function* () {
      expect(
        yield* SystemContext.reconcile(SystemContext.empty, {
          "core/z": { value: "z", removed: "Removed z" },
          "core/a": { value: "a", removed: "Removed a" },
        }),
      ).toMatchObject({ _tag: "Updated", text: "Removed a\n\nRemoved z" })
    }),
  )

  it.effect("rejects empty model-visible renderings", () =>
    Effect.gen(function* () {
      const exit = yield* SystemContext.initialize(
        stringContext({ key: "core/empty", value: "value", baseline: () => "" }),
      ).pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit))
        expect(Cause.squash(exit.cause)).toEqual(
          new SystemContext.InitializationBlocked({
            keys: [key("core/empty")],
            failures: [
              { key: key("core/empty"), reason: "Error: System context source core/empty rendered an empty baseline" },
            ],
          }),
        )
    }),
  )

  it.effect("degrades a source whose baseline rendering throws", () =>
    Effect.gen(function* () {
      const failure = new Error("baseline failed")
      const context = SystemContext.combine([
        stringContext({
          key: "core/date",
          value: "2026-06-04",
          baseline: () => {
            throw failure
          },
        }),
        stringContext({ key: "core/location", value: "/repo", baseline: (value) => `Directory: ${value}` }),
      ])

      expect(yield* SystemContext.reconcile(context, {})).toEqual({
        _tag: "Updated",
        text: "Directory: /repo",
        snapshot: { "core/location": { value: "/repo" } },
      })

      const logged = yield* TestConsole.logLines
      expect(logged).toContain("system context source rendering failed")
      expect(logged).toContainEqual({ key: key("core/date"), error: failure })

      const exit = yield* SystemContext.initialize(context).pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit))
        expect(Cause.squash(exit.cause)).toEqual(
          new SystemContext.InitializationBlocked({
            keys: [key("core/date")],
            failures: [{ key: key("core/date"), reason: "Error: baseline failed" }],
          }),
        )
    }),
  )

  it.effect("degrades a source whose removal rendering throws", () =>
    Effect.gen(function* () {
      const failure = new Error("removal failed")
      const context = SystemContext.combine([
        stringContext({
          key: "core/date",
          value: "2026-06-04",
          removed: () => {
            throw failure
          },
        }),
        stringContext({ key: "core/location", value: "/repo", baseline: (value) => `Directory: ${value}` }),
      ])

      // The removal message is stored alongside the value, so it is rendered by
      // whichever admission renders the snapshot.
      expect(yield* SystemContext.reconcile(context, {})).toEqual({
        _tag: "Updated",
        text: "Directory: /repo",
        snapshot: { "core/location": { value: "/repo" } },
      })
      expect(yield* TestConsole.logLines).toContainEqual({ key: key("core/date"), error: failure })
    }),
  )

  it.effect("degrades a source whose update rendering throws", () =>
    Effect.gen(function* () {
      const failure = new Error("update failed")
      const previous = {
        "core/date": { value: "2026-06-03", removed: "The date was removed." },
        "core/location": { value: "/repo" },
      }
      const context = SystemContext.combine([
        stringContext({
          key: "core/date",
          value: "2026-06-04",
          update: () => {
            throw failure
          },
          removed: () => "The date was removed.",
        }),
        stringContext({
          key: "core/location",
          value: "/other",
          update: (_previous, current) => `Directory: ${current}`,
        }),
      ])

      expect(yield* SystemContext.reconcile(context, previous)).toEqual({
        _tag: "Updated",
        text: "Directory: /other",
        snapshot: {
          "core/date": { value: "2026-06-03", removed: "The date was removed." },
          "core/location": { value: "/other" },
        },
      })

      const logged = yield* TestConsole.logLines
      expect(logged).toContain("system context source rendering failed")
      expect(logged).toContainEqual({ key: key("core/date"), error: failure })
    }),
  )

  it.effect("degrades a source whose observation dies", () =>
    Effect.gen(function* () {
      const failure = new Error("load failed")
      const previous = { "core/remote": { value: "instructions", removed: "Instructions removed" } }
      const context = SystemContext.combine([
        SystemContext.make({
          key: key("core/remote"),
          codec: Schema.toCodecJson(Schema.String),
          load: Effect.die(failure),
          baseline: String,
          update: (_previous, current) => current,
          removed: () => "Instructions removed",
        }),
        stringContext({ key: "core/location", value: "/repo", baseline: (value) => `Directory: ${value}` }),
      ])

      expect(yield* SystemContext.reconcile(context, previous)).toEqual({
        _tag: "Updated",
        text: "Directory: /repo",
        snapshot: {
          "core/remote": { value: "instructions", removed: "Instructions removed" },
          "core/location": { value: "/repo" },
        },
      })
      expect(yield* SystemContext.replace(context, previous)).toEqual({ _tag: "ReplacementBlocked" })

      const logged = yield* TestConsole.logLines
      expect(logged).toContain("system context source failed")
      expect(logged).toContainEqual({ key: key("core/remote"), defect: failure })
    }),
  )

  it.effect("degrades a source that misses the observation deadline", () =>
    Effect.gen(function* () {
      const context = SystemContext.combine([
        SystemContext.make({
          key: key("core/remote"),
          codec: Schema.toCodecJson(Schema.String),
          load: Effect.never,
          baseline: String,
          update: (_previous, current) => current,
        }),
        stringContext({ key: "core/location", value: "/repo", baseline: (value) => `Directory: ${value}` }),
      ])

      const fiber = yield* SystemContext.reconcile(context, {}).pipe(Effect.forkChild)
      yield* TestClock.adjust(SystemContext.OBSERVATION_TIMEOUT)

      expect(yield* Fiber.join(fiber)).toEqual({
        _tag: "Updated",
        text: "Directory: /repo",
        snapshot: { "core/location": { value: "/repo" } },
      })

      const logged = yield* TestConsole.logLines
      expect(logged).toContain("system context source timed out")
      expect(logged).toContainEqual({ key: key("core/remote") })
    }),
  )

  it.effect("blocks initialization when a source misses the observation deadline", () =>
    Effect.gen(function* () {
      const context = SystemContext.combine([
        SystemContext.make({
          key: key("core/remote"),
          codec: Schema.toCodecJson(Schema.String),
          load: Effect.never,
          baseline: String,
          update: (_previous, current) => current,
        }),
        stringContext({ key: "core/location", value: "/repo" }),
      ])

      const fiber = yield* SystemContext.initialize(context).pipe(Effect.exit, Effect.forkChild)
      yield* TestClock.adjust(SystemContext.OBSERVATION_TIMEOUT)
      const exit = yield* Fiber.join(fiber)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit))
        expect(Cause.squash(exit.cause)).toEqual(
          new SystemContext.InitializationBlocked({ keys: [key("core/remote")] }),
        )
      expect(yield* TestConsole.logLines).toContain("system context source timed out")
    }),
  )

  it.effect("withdraws every source while the kill switch is set", () => {
    let loads = 0
    const context = SystemContext.make({
      key: key("core/date"),
      codec: Schema.toCodecJson(Schema.String),
      load: Effect.sync(() => {
        loads++
        return "2026-06-04"
      }),
      baseline: String,
      update: (_previous, current) => current,
    })
    // The stored source carries no removal text, so treating the withdrawn keys
    // as removed would replace the generation and discard this snapshot.
    const previous = { "core/date": { value: "2026-06-03" } }
    // Constructed while the switch is clear: the switch has to be read when these
    // run, not when they are built, or setting it mid-session changes nothing.
    const initializing = SystemContext.initialize(context)
    const reconciling = SystemContext.reconcile(context, previous)
    const replacing = SystemContext.replace(context, previous)

    return withEnv({ TRAPGAINT_DISABLE_SYSTEM_CONTEXT: "1" }, () =>
      Effect.gen(function* () {
        expect(SystemContext.withdrawn()).toBe(true)
        expect(yield* initializing).toEqual({ baseline: "", snapshot: {} })
        expect(yield* reconciling).toEqual({ _tag: "Unchanged" })
        expect(yield* replacing).toEqual({ _tag: "ReplacementBlocked" })
        expect(loads).toBe(0)
      }),
    )
  })

  it.effect("ignores a kill switch set to a falsy value", () =>
    withEnv({ TRAPGAINT_DISABLE_SYSTEM_CONTEXT: "false" }, () =>
      Effect.gen(function* () {
        expect(SystemContext.withdrawn()).toBe(false)
        expect(yield* SystemContext.initialize(stringContext({ key: "core/date", value: "2026-06-04" }))).toEqual({
          baseline: "2026-06-04",
          snapshot: { "core/date": { value: "2026-06-04" } },
        })
      }),
    ),
  )

  it.effect("keeps an admitted generation intact while the kill switch is set", () =>
    withEnv({ TRAPGAINT_DISABLE_SYSTEM_CONTEXT: "1" }, () =>
      Effect.gen(function* () {
        // A stored generation is what `SessionContextEpoch` would already have
        // persisted, and neither result writes: refresh is Unchanged and the
        // rebaseline blocks, so the durable baseline survives the switch.
        const previous = { "core/date": { value: "2026-06-03", removed: "The date was removed." } }
        const context = stringContext({ key: "core/date", value: "2026-06-04" })

        expect(yield* SystemContext.reconcile(context, previous)).toEqual({ _tag: "Unchanged" })
        expect(yield* SystemContext.replace(context, previous)).toEqual({ _tag: "ReplacementBlocked" })
      }),
    ),
  )

  it.effect("requests replacement when a stored value no longer decodes", () =>
    Effect.gen(function* () {
      expect(
        yield* SystemContext.reconcile(stringContext({ key: "core/date", value: "2026-06-04" }), {
          "core/date": { value: 42, removed: "Date removed" },
        }),
      ).toMatchObject({ _tag: "ReplacementReady" })
    }),
  )

  it.effect("replaces from one coherent source observation", () =>
    Effect.gen(function* () {
      let loads = 0
      const context = SystemContext.make({
        key: key("core/date"),
        codec: Schema.toCodecJson(Schema.String),
        load: Effect.sync(() => {
          loads++
          return "2026-06-04"
        }),
        baseline: String,
        update: (_previous, current) => current,
      })

      expect(yield* SystemContext.reconcile(context, { "core/date": { value: 42 } })).toMatchObject({
        _tag: "ReplacementReady",
        generation: { baseline: "2026-06-04" },
      })
      expect(loads).toBe(1)
    }),
  )

  it.effect("does not render discarded updates while replacing", () =>
    Effect.gen(function* () {
      let updates = 0
      const context = SystemContext.combine([
        stringContext({
          key: "core/date",
          value: "2026-06-04",
          update: () => {
            updates++
            return "updated"
          },
        }),
        stringContext({ key: "core/location", value: "/repo" }),
      ])

      expect(
        yield* SystemContext.reconcile(context, {
          "core/date": { value: "2026-06-03" },
          "core/location": { value: 42 },
        }),
      ).toMatchObject({ _tag: "ReplacementReady" })
      expect(updates).toBe(0)
    }),
  )

  it.effect("blocks an incompatible replacement while another admitted source is unavailable", () =>
    Effect.gen(function* () {
      const previous = {
        "core/date": { value: 42, removed: "Date removed" },
        "core/remote": { value: "instructions", removed: "Instructions removed" },
      }
      const context = SystemContext.combine([
        stringContext({ key: "core/date", value: "2026-06-04" }),
        stringContext({ key: "core/remote", value: SystemContext.unavailable }),
      ])

      expect(yield* SystemContext.reconcile(context, previous)).toEqual({ _tag: "ReplacementBlocked" })
      expect(yield* SystemContext.replace(context, previous)).toEqual({ _tag: "ReplacementBlocked" })
    }),
  )

  it.effect("rejects duplicate source keys", () =>
    Effect.sync(() => {
      expect(() =>
        SystemContext.combine([
          stringContext({ key: "core/date", value: "one" }),
          stringContext({ key: "core/date", value: "two" }),
        ]),
      ).toThrow(new SystemContext.DuplicateKeyError({ key: key("core/date") }))
    }),
  )

  it.effect("combines contexts in order", () =>
    Effect.gen(function* () {
      expect(
        (yield* SystemContext.initialize(
          SystemContext.combine([
            stringContext({ key: "core/date", value: "date" }),
            stringContext({ key: "core/location", value: "location" }),
          ]),
        )).baseline,
      ).toBe("date\n\nlocation")
    }),
  )

  it.effect("requires namespaced source keys", () =>
    Effect.sync(() => {
      const decodeKey = Schema.decodeUnknownSync(SystemContext.Key)

      expect(decodeKey("core/date")).toBe(key("core/date"))
      expect(() => decodeKey("date")).toThrow()
    }),
  )

  it.effect("requires namespaced durable snapshot keys", () =>
    Effect.sync(() => {
      const decodeSnapshot = Schema.decodeUnknownSync(SystemContext.Snapshot)

      expect(Object.keys(decodeSnapshot({ "core/date": { value: "date" } }))).toEqual(["core/date"])
      expect(() => decodeSnapshot({ date: { value: "date" } })).toThrow()
      expect(() => decodeSnapshot({ "core/date": { value: "date", removed: "" } })).toThrow()
    }),
  )
})
