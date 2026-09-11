export * as SystemContext from "./index"

import { Duration, Effect, Option, Schema } from "effect"
import { Flag } from "../flag/flag"

/**
 * Models privileged system context as independently refreshable typed sources.
 *
 * `Source<A>` describes how to observe, compare, and render one value. `make`
 * closes over `A`, producing an opaque `SystemContext` that composes uniformly
 * with contexts built from other value types. Interpreters observe the composed
 * context once, then produce a durable structured
 * `Snapshot` alongside the exact model-visible baseline or update text.
 *
 * Returning `unavailable` means observation failed temporarily. It differs from
 * removing a source from the context: refresh preserves the admitted snapshot,
 * and replacement waits rather than silently constructing an incomplete baseline.
 *
 * `unavailable` is also how one misbehaving source is contained. A `load` that
 * dies or overruns `OBSERVATION_TIMEOUT`, and a `baseline`, `update` or
 * `removed` that throws, degrade that source alone: observation never fails the
 * turn that runs it, and the source keeps whatever it had already admitted. A
 * contained rendering still reports the error it threw, as a warning and, when
 * it blocks initialization, on `InitializationBlocked`.
 *
 * `TRAPGAINT_DISABLE_SYSTEM_CONTEXT` withdraws every source from observation and
 * reports an existing snapshot's keys as unavailable rather than as removed.
 * `withdrawn` exposes it so callers keep the switch read-only with respect to
 * durable state: refresh freezes an existing generation, and nothing durable may
 * be created from the empty one it produces.
 *
 * @module
 */

/** Stable namespaced identity for one independently refreshable context source. */
export const Key = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._/-]*$/)).pipe(
  Schema.brand("SystemContext.Key"),
)
export type Key = typeof Key.Type

/** Indicates that a source could not be observed without treating it as removed. */
export const unavailable = Symbol.for("@trapgaint/SystemContext.Unavailable")
export type Unavailable = typeof unavailable

/**
 * Bounds one source's observation, and one producer of a context. Overrunning it
 * degrades that source or producer alone.
 *
 * Assembling a context and observing it are separately bounded phases, so a turn
 * waits at most twice this long for system context: producers run concurrently
 * under one bound each, then every source in the assembled context is observed
 * concurrently under one bound each. Nesting `bounded` inside a producer that is
 * itself bounded does not compound — the outer bound already caps the inner.
 */
export const OBSERVATION_TIMEOUT = Duration.millis(1000)

/** Defines one typed source before its value type is hidden by `make`. */
export interface Source<A> {
  readonly key: Key
  readonly codec: Schema.Codec<A, Schema.Json, never, never>
  readonly load: Effect.Effect<A | Unavailable>
  readonly baseline: (current: A) => string
  readonly update: (previous: A, current: A) => string
  readonly removed?: (previous: A) => string
}

const ContextTypeId: unique symbol = Symbol.for("@trapgaint/SystemContext")

/** Opaque carrier for composable system context sources. */
export interface SystemContext {
  readonly [ContextTypeId]: ReadonlyArray<PackedSource>
}

/** Durable comparison state for one admitted source. */
export const SourceSnapshot = Schema.Struct({
  value: Schema.Json,
  removed: Schema.optional(Schema.NonEmptyString),
})
export type SourceSnapshot = typeof SourceSnapshot.Type

/** Durable structured comparison state for one active context generation. */
export const Snapshot = Schema.Record(Key, SourceSnapshot)
export type Snapshot = Readonly<Record<string, SourceSnapshot>>

export interface Generation {
  readonly baseline: string
  readonly snapshot: Snapshot
}

export interface Updated {
  readonly _tag: "Updated"
  readonly text: string
  readonly snapshot: Snapshot
}

export interface ReplacementReady {
  readonly _tag: "ReplacementReady"
  readonly generation: Generation
}

export interface ReplacementBlocked {
  readonly _tag: "ReplacementBlocked"
}

export type ReplacementResult = ReplacementReady | ReplacementBlocked
export type ReconcileResult = { readonly _tag: "Unchanged" } | Updated | ReplacementResult

export class InitializationBlocked extends Schema.TaggedErrorClass<InitializationBlocked>()(
  "SystemContext.InitializationBlocked",
  {
    keys: Schema.Array(Key),
    // Only the sources whose own rendering threw carry a reason; a source that
    // could not be observed has no error to report.
    failures: Schema.optional(Schema.Array(Schema.Struct({ key: Key, reason: Schema.String }))),
  },
) {
  override get message() {
    const reasons = (this.failures ?? []).map((failure) => `${failure.key}: ${failure.reason}`)
    return [
      `System context initialization blocked by unavailable sources: ${this.keys.join(", ")}`,
      ...(reasons.length === 0 ? [] : [reasons.join("; ")]),
    ].join(" — ")
  }
}

export class DuplicateKeyError extends Schema.TaggedErrorClass<DuplicateKeyError>()("SystemContext.DuplicateKeyError", {
  key: Key,
}) {
  override get message() {
    return `Duplicate system context key: ${this.key}`
  }
}

interface PackedSource {
  readonly key: Key
  readonly load: Effect.Effect<Loaded | Unavailable>
}

interface Loaded {
  readonly baseline: () => Rendered | Degraded
  readonly compare: (previous: Schema.Json) => Compared
}

interface Rendered {
  readonly _tag: "Rendered"
  readonly text: string
  readonly snapshot: SourceSnapshot
}

// Carries the error out of a caller-supplied rendering that threw, so the
// effectful layer that contains it can still report what went wrong. Distinct
// from the public `unavailable` sentinel, which a source returns deliberately.
interface Degraded {
  readonly _tag: "Degraded"
  readonly error: unknown
}

type Compared =
  | Degraded
  | { readonly _tag: "Incompatible" }
  | { readonly _tag: "Unchanged" }
  | { readonly _tag: "Updated"; readonly render: () => Rendered | Degraded }

interface Failure {
  readonly key: Key
  readonly error: unknown
}

// Rendering happens outside Effect, so both interpreters hand their contained
// failures back to the effectful layer that reports them alongside the result.
interface Reconciled {
  readonly result: { readonly _tag: "Unchanged" } | Updated | { readonly _tag: "Replace" }
  readonly failures: ReadonlyArray<Failure>
}

interface Replaced {
  readonly result: ReplacementResult
  readonly failures: ReadonlyArray<Failure>
}

interface AvailableEntry extends Loaded {
  readonly _tag: "Available"
  readonly key: Key
}

interface UnavailableEntry {
  readonly _tag: "Unavailable"
  readonly key: Key
}

type Entry = AvailableEntry | UnavailableEntry

/** The identity context. */
export const empty = context([])

/** Closes a typed source into a context that composes with differently typed sources. */
export function make<A>(source: Source<A>): SystemContext {
  const decode = Schema.decodeUnknownOption(source.codec)
  const encode = Schema.encodeSync(source.codec)
  const equivalent = Schema.toEquivalence(source.codec)
  return context([
    {
      key: source.key,
      load: source.load.pipe(
        Effect.map((value) => {
          if (isUnavailable(value)) return value
          const snapshot = (): SourceSnapshot => ({
            value: encode(value),
            ...(source.removed ? { removed: requireText(source.key, "removal", source.removed(value)) } : {}),
          })
          return {
            baseline: () =>
              contain(
                (): Rendered => ({
                  _tag: "Rendered",
                  text: requireText(source.key, "baseline", source.baseline(value)),
                  snapshot: snapshot(),
                }),
              ),
            compare: (previous) =>
              contain(
                (): Compared =>
                  Option.match(decode(previous), {
                    onNone: (): Compared => ({ _tag: "Incompatible" }),
                    onSome: (decoded): Compared =>
                      equivalent(decoded, value)
                        ? { _tag: "Unchanged" }
                        : {
                            _tag: "Updated",
                            render: () =>
                              contain(
                                (): Rendered => ({
                                  _tag: "Rendered",
                                  text: requireText(source.key, "update", source.update(decoded, value)),
                                  snapshot: snapshot(),
                                }),
                              ),
                          },
                  }),
              ),
          }
        }),
      ),
    },
  ])
}

/** Combines contexts in order and rejects duplicate source keys immediately. */
export function combine(values: ReadonlyArray<SystemContext>): SystemContext {
  const sources = values.flatMap((value) => value[ContextTypeId])
  assertUniqueKeys(sources)
  return context(sources)
}

/** Reports whether the kill switch has withdrawn every source from observation. */
export function withdrawn() {
  return Flag.TRAPGAINT_DISABLE_SYSTEM_CONTEXT
}

/**
 * Bounds and contains one producer of a context, so a producer that hangs or dies
 * costs its own sources rather than the turn.
 *
 * Producers do filesystem and network work outside any source's `load`, so the
 * bound inside `observe` cannot reach them: by the time `initialize`, `reconcile`
 * or `replace` receives a context, every producer has already run. Every producer
 * on the turn path has to be wrapped here instead. A producer that cannot deliver
 * contributes no sources, which the algebra already handles — absent keys are
 * either new or removed, never silently wrong.
 */
export function bounded(key: Key, producer: Effect.Effect<SystemContext>) {
  return producer.pipe(
    Effect.timeoutOrElse({
      duration: OBSERVATION_TIMEOUT,
      orElse: () => Effect.logWarning("system context producer timed out", { key }).pipe(Effect.as(empty)),
    }),
    Effect.catchDefect((defect) =>
      Effect.logWarning("system context producer failed", { key, defect }).pipe(Effect.as(empty)),
    ),
  )
}

const observe = (value: SystemContext, previous: Snapshot) =>
  // Suspended so the kill switch and the stored keys are read when this runs,
  // not when it is built: the CLI, tests and external tooling set the switch
  // after the effect that observes the context has been constructed.
  Effect.suspend(() => {
    // The kill switch withdraws every source, so admitted keys are absent from the
    // observation. Absence means removal, which would either rewrite the durable
    // snapshot through a replacement or emit every stored removal message at once,
    // so report them as unavailable instead: refresh freezes the stored snapshot
    // and replacement blocks, exactly as an outage of all sources would.
    if (withdrawn())
      return Effect.succeed(Object.keys(previous).map((key): Entry => ({ _tag: "Unavailable", key: Key.make(key) })))
    return Effect.forEach(
      value[ContextTypeId],
      (source) => {
        const degraded: Entry = { _tag: "Unavailable", key: source.key }
        return source.load.pipe(
          Effect.timeoutOrElse({
            duration: OBSERVATION_TIMEOUT,
            orElse: () =>
              Effect.logWarning("system context source timed out", { key: source.key }).pipe(Effect.as(unavailable)),
          }),
          Effect.map(
            (result): Entry => (result === unavailable ? degraded : { _tag: "Available", key: source.key, ...result }),
          ),
          Effect.catchDefect((defect) =>
            Effect.logWarning("system context source failed", { key: source.key, defect }).pipe(Effect.as(degraded)),
          ),
        )
      },
      { concurrency: "unbounded" },
    )
  })

/** Creates the immutable baseline and durable snapshot for a new generation. */
export function initialize(value: SystemContext): Effect.Effect<Generation, InitializationBlocked> {
  return observe(value, {}).pipe(
    Effect.flatMap((entries) => {
      // Checked before rendering: an unobserved source blocks this generation
      // whatever the healthy sources would render, and rendering them costs one
      // encode per source.
      const unobserved = entries.flatMap((entry) => (entry._tag === "Unavailable" ? [entry.key] : []))
      if (unobserved.length > 0) return new InitializationBlocked({ keys: unobserved })
      const observed = renderBaselines(entries)
      if (observed.unavailable.length === 0) return Effect.succeed(observed.generation)
      return logFailures(observed.failures).pipe(
        Effect.andThen(
          new InitializationBlocked({
            keys: observed.unavailable,
            failures: observed.failures.map((failure) => ({ key: failure.key, reason: String(failure.error) })),
          }),
        ),
      )
    }),
  )
}

/** Renders every admitted baseline, reporting the sources that could not be observed or rendered. */
function renderBaselines(entries: ReadonlyArray<Entry>) {
  const rendered = entries.flatMap((entry) =>
    entry._tag === "Unavailable" ? [] : [[entry.key, entry.baseline()] as const],
  )
  const admitted = rendered.flatMap(([key, result]) => (result._tag === "Degraded" ? [] : [[key, result] as const]))
  const keys = new Set(admitted.map(([key]) => key))
  return {
    generation: {
      baseline: render(admitted.map(([, result]) => result.text)),
      snapshot: Object.fromEntries(admitted.map(([key, result]) => [key, result.snapshot])),
    },
    unavailable: entries.flatMap((entry) => (keys.has(entry.key) ? [] : [entry.key])),
    failures: rendered.flatMap(([key, result]) => (result._tag === "Degraded" ? [{ key, error: result.error }] : [])),
  }
}

/** Reconciles current source values with one active generation. */
export function reconcile(value: SystemContext, previous: Snapshot): Effect.Effect<ReconcileResult> {
  return observe(value, previous).pipe(
    Effect.flatMap((entries): Effect.Effect<ReconcileResult> => {
      const reconciled = reconcileObservation(entries, previous)
      if (reconciled.result._tag !== "Replace")
        return logFailures(reconciled.failures).pipe(Effect.as(reconciled.result))
      const replacement = replaceObservation(entries, previous)
      return logFailures([...reconciled.failures, ...replacement.failures]).pipe(Effect.as(replacement.result))
    }),
  )
}

function reconcileObservation(entries: ReadonlyArray<Entry>, previous: Snapshot): Reconciled {
  const keys = new Set(entries.map((entry) => entry.key))
  const failures: Failure[] = []
  const comparisons = new Map<Key, Compared>()
  for (const entry of entries) {
    if (entry._tag === "Unavailable") continue
    const stored = getSnapshot(previous, entry.key)
    if (!stored) continue
    const compared = entry.compare(stored.value)
    if (compared._tag === "Degraded") failures.push({ key: entry.key, error: compared.error })
    if (compared._tag === "Incompatible") return { result: { _tag: "Replace" }, failures }
    comparisons.set(entry.key, compared)
  }
  for (const key of Object.keys(previous).sort()) {
    if (keys.has(Key.make(key))) continue
    if (previous[key].removed === undefined) return { result: { _tag: "Replace" }, failures }
  }

  const snapshot: Record<string, SourceSnapshot> = {}
  const updates: string[] = []
  for (const entry of entries) {
    const stored = getSnapshot(previous, entry.key)
    if (entry._tag === "Unavailable") {
      if (stored) snapshot[entry.key] = stored
      continue
    }
    if (!stored) {
      const rendered = entry.baseline()
      // A source that cannot render its own admission stays out of this
      // generation, exactly as an unavailable source with nothing stored does.
      if (rendered._tag === "Degraded") {
        failures.push({ key: entry.key, error: rendered.error })
        continue
      }
      updates.push(rendered.text)
      snapshot[entry.key] = rendered.snapshot
      continue
    }
    const compared = comparisons.get(entry.key)
    if (compared === undefined || compared._tag === "Incompatible")
      throw new Error(`Missing comparison for system context source ${entry.key}`)
    if (compared._tag === "Degraded" || compared._tag === "Unchanged") {
      snapshot[entry.key] = stored
      continue
    }
    const rendered = compared.render()
    // Keep the admitted snapshot when the update cannot be rendered: the model
    // hears nothing, and the next refresh compares against what it last saw.
    if (rendered._tag === "Degraded") {
      failures.push({ key: entry.key, error: rendered.error })
      snapshot[entry.key] = stored
      continue
    }
    updates.push(rendered.text)
    snapshot[entry.key] = rendered.snapshot
  }
  for (const key of Object.keys(previous).sort()) {
    if (keys.has(Key.make(key))) continue
    const removed = previous[key].removed
    if (removed === undefined) throw new Error(`Missing removal rendering for system context source ${key}`)
    updates.push(removed)
  }
  if (updates.length === 0) return { result: { _tag: "Unchanged" }, failures }
  return { result: { _tag: "Updated", text: render(updates), snapshot }, failures }
}

/** Creates a complete replacement generation or blocks while admitted context is unavailable. */
export function replace(value: SystemContext, previous: Snapshot): Effect.Effect<ReplacementResult> {
  return observe(value, previous).pipe(
    Effect.flatMap((entries) => {
      const replacement = replaceObservation(entries, previous)
      return logFailures(replacement.failures).pipe(Effect.as(replacement.result))
    }),
  )
}

function replaceObservation(entries: ReadonlyArray<Entry>, previous: Snapshot): Replaced {
  // Checked before rendering: an admitted source that could not be observed
  // blocks the replacement whatever the healthy sources would render.
  if (entries.some((entry) => entry._tag === "Unavailable" && getSnapshot(previous, entry.key) !== undefined))
    return { result: { _tag: "ReplacementBlocked" }, failures: [] }
  const observed = renderBaselines(entries)
  // A source that cannot render its own baseline is as absent as one that could
  // not be observed, so it blocks the replacement once it has been admitted.
  if (observed.unavailable.some((key) => getSnapshot(previous, key) !== undefined))
    return { result: { _tag: "ReplacementBlocked" }, failures: observed.failures }
  return { result: { _tag: "ReplacementReady", generation: observed.generation }, failures: observed.failures }
}

function context(sources: ReadonlyArray<PackedSource>): SystemContext {
  return { [ContextTypeId]: sources }
}

function render(parts: ReadonlyArray<string>) {
  return parts.join("\n\n")
}

function getSnapshot(snapshot: Snapshot, key: Key) {
  return Object.hasOwn(snapshot, key) ? snapshot[key] : undefined
}

function isUnavailable(value: unknown): value is Unavailable {
  return value === unavailable
}

// Renderers, codecs and the empty-text invariant all run inside caller-supplied
// synchronous functions, so a throw is one source misbehaving rather than a
// reason to fail the turn that observes it. The error travels with the
// degradation so the effectful layer can still report it.
function contain<A>(attempt: () => A): A | Degraded {
  try {
    return attempt()
  } catch (error) {
    return { _tag: "Degraded", error }
  }
}

function logFailures(failures: ReadonlyArray<Failure>) {
  return Effect.forEach(
    failures,
    (failure) =>
      Effect.logWarning("system context source rendering failed", { key: failure.key, error: failure.error }),
    { discard: true },
  )
}

function requireText(key: Key, kind: string, text: string) {
  if (text.length === 0) throw new Error(`System context source ${key} rendered an empty ${kind}`)
  return text
}

function assertUniqueKeys(sources: ReadonlyArray<PackedSource>) {
  const keys = new Set<Key>()
  for (const source of sources) {
    if (keys.has(source.key)) throw new DuplicateKeyError({ key: source.key })
    keys.add(source.key)
  }
}
