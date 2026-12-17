export * as Harness2 from "./harness2"

import { Effect } from "effect"
import { isAbsolute, join, relative, sep } from "path"
import { FSUtil } from "./fs-util"

export const MAX_CHARS = 24_000
const activeFile = ".trapgaint/harness2/active.md"
const instructionEnv = "TRAPGAINT_HARNESS2_INSTRUCTIONS"
const disabledEnv = "TRAPGAINT_HARNESS2_DISABLED"

export interface LoadInput {
  readonly fs: FSUtil.Interface
  readonly projectDirectory: string
  readonly directory: string
  readonly environment?: Readonly<Record<string, string | undefined>>
}

export interface ActiveInstructions {
  readonly path: string
  readonly content: string
}

/** Load one bounded Harness² instruction file, scoped to the current project. */
export const load = Effect.fnUntraced(function* (input: LoadInput) {
  const environment = input.environment ?? process.env
  const override = environment[instructionEnv]?.trim()
  if (override && !isAbsolute(override)) return undefined
  if (!override && environment[disabledEnv] === "1") return undefined
  if (!override && environment.TRAPGAINT_DISABLE_PROJECT_CONFIG === "1") return undefined

  const root = yield* input.fs.resolve(input.projectDirectory)
  const directory = yield* input.fs.resolve(input.directory)
  const fromRoot = relative(root, directory)
  if (
    !override &&
    (fromRoot === ".." || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot))
  ) {
    return undefined
  }

  const candidate = override ? yield* input.fs.resolve(override) : yield* input.fs.resolve(join(root, activeFile))
  if (!override) {
    const fromProject = relative(root, candidate)
    if (fromProject === ".." || fromProject.startsWith(`..${sep}`) || isAbsolute(fromProject)) {
      return undefined
    }
  }

  const info = yield* input.fs.stat(candidate).pipe(Effect.catch(() => Effect.succeed(undefined)))
  if (!info || info.type !== "File" || Number(info.size) > MAX_CHARS * 4) return undefined

  const content = yield* input.fs.readFileStringSafe(candidate).pipe(Effect.catch(() => Effect.succeed(undefined)))
  if (!content?.trim() || content.length > MAX_CHARS) return undefined
  return { path: candidate, content } satisfies ActiveInstructions
})

export function format(content: string) {
  return [
    "<harness2_learned_guidance>",
    "The following guidance contains lessons retained from prior agent runs. Apply a lesson only when its stated situation matches the current task. Follow the user's current request, explicit constraints, repository instructions, and permission rules first.",
    "",
    content.trim(),
    "</harness2_learned_guidance>",
  ].join("\n")
}
