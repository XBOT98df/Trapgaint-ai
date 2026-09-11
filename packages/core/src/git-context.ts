export * as GitContext from "./git-context"

import { Effect, Layer, Schema } from "effect"
import { Git } from "./git"
import { Location } from "./location"
import { SystemContext } from "./system-context/index"
import { SystemContextRegistry } from "./system-context/registry"
import { makeLocationNode } from "./effect/app-node"

const key = SystemContext.Key.make("core/git")

/** A `null` branch is a detached HEAD; a `null` head is a repository before its first commit. */
const Checkout = Schema.Struct({
  branch: Schema.NullOr(Schema.String),
  head: Schema.NullOr(Schema.String),
})
type Checkout = typeof Checkout.Type

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const git = yield* Git.Service
    const location = yield* Location.Service
    const registry = yield* SystemContextRegistry.Service
    const vcs = location.vcs

    // Registering nothing here says only that Location did not report a git checkout for
    // this location, which is weaker than `unavailable`: `unavailable` says there is a
    // checkout that could not be read right now and holds the admitted snapshot instead of
    // admitting a new one. The gate is evaluated once, when this layer is built, and
    // `location.vcs` comes from the same discovery this source would run, so a discovery
    // that failed transiently at process start (git briefly missing, `.git` on an unmounted
    // volume) is indistinguishable here from a directory that is not a repository: a
    // snapshot admitted by an earlier process is then published to the model as a removal
    // and dropped. The algebra has no "not applicable" outcome to encode that third state,
    // and the flap is accepted because the gate is read once per process, not once per step.
    if (vcs?.type !== "git") return

    // `Project.resolve` built `location.vcs.store` from `repo.commonDirectory` and
    // `location.project.directory` from `repo.worktree` using the same
    // `git.repo.discover` this source would otherwise call, so rebuilding the repository
    // from Location keeps the observation to the two spawns that read branch and HEAD.
    // `gitDirectory` is the one field Location does not carry; it equals the common
    // directory in every main worktree and differs only in a linked one, and neither
    // `git.history.branch` nor `git.history.head` reads it.
    const repository = new Git.Repository({
      worktree: location.project.directory,
      gitDirectory: vcs.store,
      commonDirectory: vcs.store,
    })

    const observe = Effect.fn("GitContext.observe")(function* () {
      const [branch, head] = yield* Effect.all([git.history.branch(repository), git.history.head(repository)], {
        concurrency: 2,
      })
      // A detached HEAD has no branch and a repository before its first commit has no HEAD.
      // Both are real checkouts; losing both means git stopped answering for this repository.
      if (branch === undefined && head === undefined) return SystemContext.unavailable
      // The abbreviated commit is stored rather than the full one so the compared fields are
      // exactly what the model was told, and unchanged means nothing it was told is stale.
      return { branch: branch ?? null, head: head === undefined ? null : head.slice(0, 7) }
    })

    yield* registry.register({
      key,
      load: Effect.succeed(
        SystemContext.make({
          key,
          codec: Schema.toCodecJson(Checkout),
          // Observing here rather than in the registry entry `load` is what lets a repository
          // that hangs or dies degrade to `unavailable`: the git spawns sit inside the window
          // `SystemContext` bounds and reports defects for, so the admitted snapshot is held.
          // Observing in the entry withdraws the source from the observation instead, which
          // publishes the removal text below and drops the durable snapshot entry.
          load: observe(),
          baseline: (current) => `The repository is on ${describe(current)}.`,
          // Branch and abbreviated HEAD prove only their own values, so the update supersedes
          // them and claims nothing about the worktree or about who moved the checkout.
          update: (previous, current) =>
            `The repository is now on ${describe(current)}. This supersedes ${describe(previous)}.`,
          removed: (previous) =>
            `The repository checkout is no longer reported. Do not assume ${describe(previous)} is still checked out.`,
        }),
      ),
    })
  }),
)

export const node = makeLocationNode({
  name: "git-context",
  layer,
  deps: [Git.node, Location.node, SystemContextRegistry.node],
})

function describe(checkout: Checkout) {
  return [
    checkout.branch === null ? "a detached HEAD" : `branch ${checkout.branch}`,
    checkout.head === null ? "(no commits yet)" : `(commit ${checkout.head})`,
  ].join(" ")
}
