import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { Database } from "@trapgaint-ai/core/database/database"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { EventV2 } from "@trapgaint-ai/core/event"
import { ProjectV2 } from "@trapgaint-ai/core/project"
import { ProjectTable } from "@trapgaint-ai/core/project/sql"
import { AbsolutePath } from "@trapgaint-ai/core/schema"
import { SessionContextEpoch } from "@trapgaint-ai/core/session/context-epoch"
import { SessionSchema } from "@trapgaint-ai/core/session/schema"
import { SessionContextEpochTable, SessionTable } from "@trapgaint-ai/core/session/sql"
import { SystemContext } from "@trapgaint-ai/core/system-context"
import { testEffect } from "./lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Database.node, EventV2.node])))

const context = Effect.succeed(
  SystemContext.make({
    key: SystemContext.Key.make("core/date"),
    codec: Schema.toCodecJson(Schema.String),
    load: Effect.succeed("2026-06-04"),
    baseline: (date) => `Today's date is ${date}.`,
    update: (_previous, date) => `The date is now ${date}.`,
  }),
)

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

const insertSession = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
  const db = (yield* Database.Service).db
  yield* db
    .insert(ProjectTable)
    .values({ id: ProjectV2.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
  yield* db
    .insert(SessionTable)
    .values({
      id: sessionID,
      project_id: ProjectV2.ID.global,
      slug: "context-epoch",
      directory: "/project",
      title: "Context epoch",
      version: "test",
    })
    .run()
  return db
})

const stored = Effect.fnUntraced(function* (sessionID: SessionSchema.ID) {
  const db = (yield* Database.Service).db
  return yield* db
    .select()
    .from(SessionContextEpochTable)
    .where(eq(SessionContextEpochTable.session_id, sessionID))
    .get()
})

describe("SessionContextEpoch", () => {
  it.effect("initializes for real on a later turn after the kill switch is cleared", () =>
    Effect.gen(function* () {
      const sessionID = SessionSchema.ID.make("ses_epoch_switch_init")
      const db = yield* insertSession(sessionID)

      const withdrawn = yield* withEnv({ TRAPGAINT_DISABLE_SYSTEM_CONTEXT: "1" }, () =>
        SessionContextEpoch.initialize(db, context, sessionID),
      )

      expect(withdrawn).toEqual({ baseline: "", baselineSeq: yield* EventV2.latestSequence(db, sessionID) })
      // No durable row: `advance` only ever rewrites the snapshot, so an inserted
      // empty baseline would outlive the switch for the life of this Session.
      expect(yield* stored(sessionID)).toBeUndefined()

      expect(yield* SessionContextEpoch.initialize(db, context, sessionID)).toMatchObject({
        baseline: "Today's date is 2026-06-04.",
      })
      expect(yield* stored(sessionID)).toMatchObject({ baseline: "Today's date is 2026-06-04." })
    }),
  )

  it.effect("prepares an empty baseline without storing one while the kill switch is set", () =>
    Effect.gen(function* () {
      const sessionID = SessionSchema.ID.make("ses_epoch_switch_prepare")
      const db = yield* insertSession(sessionID)
      const events = yield* EventV2.Service

      const prepared = yield* withEnv({ TRAPGAINT_DISABLE_SYSTEM_CONTEXT: "1" }, () =>
        SessionContextEpoch.prepare(db, events, context, sessionID),
      )

      expect(prepared).toEqual({ baseline: "", baselineSeq: yield* EventV2.latestSequence(db, sessionID) })
      expect(yield* stored(sessionID)).toBeUndefined()
    }),
  )

  it.effect("preserves a stored baseline while the kill switch is set", () =>
    Effect.gen(function* () {
      const sessionID = SessionSchema.ID.make("ses_epoch_switch_stored")
      const db = yield* insertSession(sessionID)
      const events = yield* EventV2.Service
      yield* SessionContextEpoch.initialize(db, context, sessionID)

      // Every source is withdrawn, so refresh reports Unchanged and a rebaseline
      // blocks: the stored generation is returned and nothing is written.
      const prepared = yield* withEnv({ TRAPGAINT_DISABLE_SYSTEM_CONTEXT: "1" }, () =>
        SessionContextEpoch.prepare(db, events, context, sessionID),
      )

      expect(prepared).toMatchObject({ baseline: "Today's date is 2026-06-04." })
      expect(yield* stored(sessionID)).toMatchObject({
        baseline: "Today's date is 2026-06-04.",
        snapshot: { "core/date": { value: "2026-06-04" } },
      })
    }),
  )
})
