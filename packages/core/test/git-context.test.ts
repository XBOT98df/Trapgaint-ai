import { describe, expect } from "bun:test"
import { $ } from "bun"
import { Effect, Fiber, Layer, Schema } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Git } from "@trapgaint-ai/core/git"
import { GitContext } from "@trapgaint-ai/core/git-context"
import { Location } from "@trapgaint-ai/core/location"
import { AbsolutePath } from "@trapgaint-ai/core/schema"
import { SystemContext } from "@trapgaint-ai/core/system-context"
import { SystemContextRegistry } from "@trapgaint-ai/core/system-context/registry"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(LayerNode.compile(Git.node))
const key = SystemContext.Key.make("core/git")
const directory = AbsolutePath.make(FSUtil.resolve("/repo"))
const store = AbsolutePath.make(FSUtil.resolve("/repo/.git"))
const first = "80b21bd66a3f4c1d9e2b7a08c5d4e3f291a6b7c8"
const second = "1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d"

/** One stubbed observation: an Effect per spawn, so a spawn can also stall or die. */
interface Observed {
  readonly branch: Effect.Effect<string | undefined>
  readonly head: Effect.Effect<string | undefined>
}

const reported = (input: { branch?: string; head?: string }): Observed => ({
  branch: Effect.succeed(input.branch),
  head: Effect.succeed(input.head),
})

const load = (input: { vcs?: "git"; observe: () => Observed }) =>
  SystemContextRegistry.Service.pipe(
    Effect.flatMap((registry) => registry.load()),
    Effect.provide(
      AppNodeBuilder.build(LayerNode.group([GitContext.node, SystemContextRegistry.node]), [
        [
          Location.node,
          Layer.succeed(
            Location.Service,
            Location.Service.of(location({ directory }, input.vcs === "git" ? { vcs: { type: "git", store } } : {})),
          ),
        ],
        [
          Git.node,
          Layer.effect(
            Git.Service,
            Git.Service.pipe(
              Effect.map((git) =>
                Git.Service.of({
                  ...git,
                  repo: {
                    ...git.repo,
                    // The source rebuilds the repository from Location; rediscovering it is
                    // the per-step cost this stub exists to forbid.
                    discover: () => Effect.die(new Error("GitContext rediscovered the repository")),
                  },
                  history: {
                    ...git.history,
                    branch: () => input.observe().branch,
                    head: () => input.observe().head,
                  },
                }),
              ),
            ),
          ).pipe(Layer.provide(LayerNode.compile(Git.node))),
        ],
      ]),
    ),
  )

/** Loads the source against a real repository through the fields `Project.resolve` stores. */
const discovered = (input: AbsolutePath) =>
  Effect.gen(function* () {
    const git = yield* Git.Service
    const repository = yield* git.repo.discover(input)
    if (!repository) return yield* Effect.die(new Error(`No repository at ${input}`))
    return {
      repository,
      context: yield* SystemContextRegistry.Service.pipe(
        Effect.flatMap((registry) => registry.load()),
        Effect.provide(
          AppNodeBuilder.build(LayerNode.group([GitContext.node, SystemContextRegistry.node]), [
            [
              Location.node,
              Layer.succeed(
                Location.Service,
                Location.Service.of(
                  location(
                    { directory: input },
                    {
                      projectDirectory: repository.worktree,
                      vcs: { type: "git", store: repository.commonDirectory },
                    },
                  ),
                ),
              ),
            ],
          ]),
        ),
      ),
    }
  })

describe("GitContext", () => {
  it.effect("reports the branch and short HEAD of the location repository", () =>
    Effect.gen(function* () {
      const context = yield* load({ vcs: "git", observe: () => reported({ branch: "main", head: first }) })

      expect((yield* SystemContext.initialize(context)).baseline).toBe(
        "The repository is on branch main (commit 80b21bd).",
      )
    }),
  )

  it.effect("reports a detached HEAD as a checkout rather than a failed observation", () =>
    Effect.gen(function* () {
      const context = load({ vcs: "git", observe: () => reported({ head: first }) })
      const initialized = yield* SystemContext.initialize(yield* context)

      expect(initialized.baseline).toBe("The repository is on a detached HEAD (commit 80b21bd).")
      // The absent branch has to survive durable storage, or every later load reports a change.
      expect(
        yield* SystemContext.reconcile(
          yield* context,
          yield* Schema.decodeUnknownEffect(SystemContext.Snapshot)(JSON.parse(JSON.stringify(initialized.snapshot))),
        ),
      ).toEqual({ _tag: "Unchanged" })
    }),
  )

  it.effect("supersedes the previous checkout without claiming the worktree changed", () =>
    Effect.gen(function* () {
      const initialized = yield* SystemContext.initialize(
        yield* load({ vcs: "git", observe: () => reported({ branch: "main", head: first }) }),
      )
      const moved = yield* load({ vcs: "git", observe: () => reported({ branch: "release", head: second }) })

      expect(yield* SystemContext.reconcile(moved, initialized.snapshot)).toEqual({
        _tag: "Updated",
        text: "The repository is now on branch release (commit 1a2b3c4). This supersedes branch main (commit 80b21bd).",
        snapshot: {
          "core/git": {
            value: { branch: "release", head: "1a2b3c4" },
            removed:
              "The repository checkout is no longer reported. Do not assume branch release (commit 1a2b3c4) is still checked out.",
          },
        },
      })
    }),
  )

  it.effect("reconciles an unchanged checkout without telling the model anything", () =>
    Effect.gen(function* () {
      const context = load({ vcs: "git", observe: () => reported({ branch: "main", head: first }) })
      const initialized = yield* SystemContext.initialize(yield* context)

      expect(yield* SystemContext.reconcile(yield* context, initialized.snapshot)).toEqual({ _tag: "Unchanged" })
    }),
  )

  it.effect("preserves the admitted checkout while git stops answering for the repository", () =>
    Effect.gen(function* () {
      const initialized = yield* SystemContext.initialize(
        yield* load({ vcs: "git", observe: () => reported({ branch: "main", head: first }) }),
      )
      const silent = yield* load({ vcs: "git", observe: () => reported({}) })

      expect(yield* SystemContext.reconcile(silent, initialized.snapshot)).toEqual({ _tag: "Unchanged" })
      expect(yield* SystemContext.initialize(silent).pipe(Effect.flip)).toMatchObject({ keys: [key] })
    }),
  )

  it.effect("degrades this source alone when a git spawn never completes", () =>
    Effect.gen(function* () {
      const initialized = yield* SystemContext.initialize(
        yield* load({ vcs: "git", observe: () => reported({ branch: "main", head: first }) }),
      )
      // Observing in the registry entry `load` instead stalls this load itself, outside the
      // window this timeout bounds.
      const stalled = yield* load({
        vcs: "git",
        observe: () => ({ branch: Effect.never, head: Effect.succeed(first) }),
      })

      const refresh = yield* SystemContext.reconcile(stalled, initialized.snapshot).pipe(Effect.forkChild)
      yield* TestClock.adjust(SystemContext.OBSERVATION_TIMEOUT)
      expect(yield* Fiber.join(refresh)).toEqual({ _tag: "Unchanged" })

      const blocked = yield* SystemContext.initialize(stalled).pipe(Effect.forkChild)
      yield* TestClock.adjust(SystemContext.OBSERVATION_TIMEOUT)
      expect(yield* Fiber.join(blocked).pipe(Effect.flip)).toMatchObject({ keys: [key] })
    }),
  )

  it.effect("degrades this source alone when a git spawn dies", () =>
    Effect.gen(function* () {
      const initialized = yield* SystemContext.initialize(
        yield* load({ vcs: "git", observe: () => reported({ branch: "main", head: first }) }),
      )
      // Observing in the registry entry `load` instead withdraws the source from the
      // observation, and a temporary git failure reaches the model as a removed checkout.
      const dying = yield* load({
        vcs: "git",
        observe: () => ({ branch: Effect.succeed("main"), head: Effect.die(new Error("git died")) }),
      })

      expect(yield* SystemContext.reconcile(dying, initialized.snapshot)).toEqual({ _tag: "Unchanged" })
      expect(yield* SystemContext.initialize(dying).pipe(Effect.flip)).toMatchObject({ keys: [key] })
    }),
  )

  it.effect("registers the source only where Location reports a git checkout", () =>
    Effect.gen(function* () {
      const spawns: string[] = []
      const observe = () => {
        spawns.push("history")
        return reported({ branch: "main", head: first })
      }

      expect(yield* SystemContext.initialize(yield* load({ observe }))).toEqual({ baseline: "", snapshot: {} })
      expect(spawns).toEqual([])

      // The same harness with a checkout does register, so the empty baseline above pins the
      // gate rather than passing for a module that is missing from the build.
      expect((yield* SystemContext.initialize(yield* load({ vcs: "git", observe }))).snapshot).toMatchObject({
        "core/git": { value: { branch: "main", head: "80b21bd" } },
      })
      expect(spawns.length).toBeGreaterThan(0)
    }),
  )

  it.live("rebuilds the repository from the two fields Location carries", () =>
    withRepository({ commit: true }, (input) =>
      Effect.gen(function* () {
        const head = yield* Effect.promise(() => revision(input))
        const found = yield* discovered(input)

        // What the source synthesizes from location.project.directory and location.vcs.store.
        expect(
          new Git.Repository({
            worktree: found.repository.worktree,
            gitDirectory: found.repository.commonDirectory,
            commonDirectory: found.repository.commonDirectory,
          }),
        ).toEqual(found.repository)
        expect((yield* SystemContext.initialize(found.context)).baseline).toBe(
          `The repository is on branch main (commit ${head.slice(0, 7)}).`,
        )
      }),
    ),
  )

  it.live("reports a branch before its first commit as a checkout without commits", () =>
    withRepository({ commit: false }, (input) =>
      Effect.gen(function* () {
        const found = yield* discovered(input)

        expect((yield* SystemContext.initialize(found.context)).baseline).toBe(
          "The repository is on branch main (no commits yet).",
        )
      }),
    ),
  )
})

function withRepository<A, E, R>(
  input: { commit: boolean },
  body: (directory: AbsolutePath) => Effect.Effect<A, E, R>,
) {
  return Effect.acquireUseRelease(
    Effect.promise(async () => {
      const root = await tmpdir()
      await create(root.path, input.commit)
      return root
    }),
    (root) => body(AbsolutePath.make(root.path)),
    (root) => Effect.promise(() => root[Symbol.asyncDispose]()),
  )
}

// HEAD is pointed at refs/heads/main explicitly so the assertions do not depend on the
// host's init.defaultBranch.
async function create(directory: string, withCommit: boolean) {
  await $`git init -q`.cwd(directory).quiet()
  await $`git symbolic-ref HEAD refs/heads/main`.cwd(directory).quiet()
  await $`git config core.fsmonitor false`.cwd(directory).quiet()
  if (!withCommit) return
  await $`git config commit.gpgsign false`.cwd(directory).quiet()
  await $`git config user.email test@trapgaint.test`.cwd(directory).quiet()
  await $`git config user.name Test`.cwd(directory).quiet()
  await $`git commit -q --allow-empty -m root`.cwd(directory).quiet()
}

async function revision(directory: string) {
  return (await $`git rev-parse HEAD`.cwd(directory).quiet().text()).trim()
}
