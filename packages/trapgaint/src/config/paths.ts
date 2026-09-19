export * as ConfigPaths from "./paths"

import path from "path"
import { Flag } from "@trapgaint-ai/core/flag/flag"
import { Global } from "@trapgaint-ai/core/global"
import { unique } from "remeda"
import * as Effect from "effect/Effect"
import { FSUtil } from "@trapgaint-ai/core/fs-util"

export const files = Effect.fn("ConfigPaths.projectFiles")(function* (
  name: string,
  directory: string,
  worktree?: string,
) {
  const afs = yield* FSUtil.Service
  return (yield* afs.up({
    targets: [`${name}.jsonc`, `${name}.json`],
    start: directory,
    stop: worktree,
  })).toReversed()
})

// Callers merge this list in order and let later entries win — config.ts's
// `merge` is `mergeDeep(result, next)`, tui.ts applies it "root-first so the
// closest file wins" — so the order below is weakest-first.
export const directories = Effect.fn("ConfigPaths.directories")(function* (directory: string, worktree?: string) {
  const afs = yield* FSUtil.Service
  // `afs.up` walks nearest-first, so the project chain needs the same
  // `.toReversed()` that `files()` applies; without it a `.trapgaint` further up
  // the tree overrode the one sitting next to you.
  const project = Flag.TRAPGAINT_DISABLE_PROJECT_CONFIG
    ? []
    : (yield* afs.up({
        targets: [".trapgaint"],
        start: directory,
        stop: worktree,
      })).toReversed()
  // `~/.trapgaint` is user-level, so it belongs with the global config dir,
  // below anything in the project — appending it last let a home directory
  // override project config. `unique` keeps the first occurrence, which is what
  // pins it here when home is also an ancestor of the project.
  const home = yield* afs.up({
    targets: [".trapgaint"],
    start: Global.Path.home,
    stop: Global.Path.home,
  })
  return unique([
    Global.Path.config,
    ...home,
    ...project,
    ...(Flag.TRAPGAINT_CONFIG_DIR ? [Flag.TRAPGAINT_CONFIG_DIR] : []),
  ])
})

export function fileInDirectory(dir: string, name: string) {
  return [path.join(dir, `${name}.json`), path.join(dir, `${name}.jsonc`)]
}
