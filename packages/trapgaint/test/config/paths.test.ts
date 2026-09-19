import { expect } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { Global } from "@trapgaint-ai/core/global"
import { Effect } from "effect"
import { ConfigPaths } from "../../src/config/paths"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(FSUtil.node))

// Both consumers of `directories()` merge the list in order and let later
// sources win — see config.ts's `merge` (mergeDeep(result, next)) and tui.ts's
// "applied root-first so the closest file wins". So index order here *is*
// precedence order, lowest first.
const tree = (...dirs: string[]) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      // realpath: on macOS os.tmpdir() is a /var -> /private/var symlink, and
      // `up` walks with string dirname comparisons against `stop`.
      const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "config-paths-")))
      for (const dir of dirs) await fs.mkdir(path.join(root, dir, ".trapgaint"), { recursive: true })
      return root
    }),
    (root) => Effect.promise(() => fs.rm(root, { recursive: true, force: true })),
  )

const withHome = (home: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const previous = process.env["TRAPGAINT_TEST_HOME"]
      process.env["TRAPGAINT_TEST_HOME"] = home
      return previous
    }),
    (previous) =>
      Effect.sync(() => {
        if (previous === undefined) delete process.env["TRAPGAINT_TEST_HOME"]
        else process.env["TRAPGAINT_TEST_HOME"] = previous
      }),
  )

// `FSUtil.up` returns nearest-first, so the project chain has to be reversed to
// be merged lowest-first. `files()` does that; `directories()` used to skip it,
// which let a `.trapgaint` further up the tree override the one next to you.
it.live("the nearest .trapgaint outranks the ones above it", () =>
  Effect.gen(function* () {
    const root = yield* tree(".", "a", path.join("a", "b"))
    const result = yield* ConfigPaths.directories(path.join(root, "a", "b"), root)

    expect(result.filter((dir) => dir.startsWith(root))).toEqual([
      path.join(root, ".trapgaint"),
      path.join(root, "a", ".trapgaint"),
      path.join(root, "a", "b", ".trapgaint"),
    ])
  }),
)

// The docs put project config above global ("project configs can override
// global defaults"), and `~/.trapgaint` is a user-level directory. Appending it
// after the project chain inverted that.
it.live("a home .trapgaint ranks below the project's", () =>
  Effect.gen(function* () {
    const home = yield* tree(".")
    const root = yield* tree(".", "a")
    yield* withHome(home)

    const result = yield* ConfigPaths.directories(path.join(root, "a"), root)
    const homeIndex = result.indexOf(path.join(home, ".trapgaint"))
    const projectIndex = result.indexOf(path.join(root, ".trapgaint"))

    expect(homeIndex).toBeGreaterThanOrEqual(0)
    expect(projectIndex).toBeGreaterThanOrEqual(0)
    expect(homeIndex).toBeLessThan(projectIndex)
    // The global config dir stays the weakest source of all.
    expect(result.indexOf(Global.Path.config)).toBe(0)
  }),
)

// Home is an ancestor of the project in the common case, so the walk finds
// `~/.trapgaint` twice. It is still a user-level directory: the deduped entry
// must keep the weaker position, not get promoted to the project's.
it.live("a home .trapgaint above the project keeps its weaker position", () =>
  Effect.gen(function* () {
    const home = yield* tree(".", "work")
    const root = path.join(home, "work")
    yield* withHome(home)

    const result = yield* ConfigPaths.directories(root)

    expect(result.filter((dir) => dir.startsWith(home))).toEqual([
      path.join(home, ".trapgaint"),
      path.join(root, ".trapgaint"),
    ])
  }),
)
