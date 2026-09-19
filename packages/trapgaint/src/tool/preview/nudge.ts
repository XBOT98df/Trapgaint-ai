import * as path from "path"
import { Effect } from "effect"
import { PreviewLaunch } from "./launch-config"
import { PreviewState } from "./state"

/**
 * The line an edit tool appends when the file it just wrote is one a browser
 * would show.
 *
 * The system prompt tells the model to verify previewable changes in a browser;
 * this is what makes it remember at the moment it matters. A prompt section read
 * two hundred messages ago loses to the momentum of the next edit, and the cost
 * of forgetting is the failure mode the preview tools exist to remove: reporting
 * a UI change as done having never looked at it.
 *
 * Deliberately quiet in the two cases where it would be noise. A project with no
 * `launch.json` has no preview to start, and a file no browser parses is not
 * previewable however web-shaped the project is -- most edits in a CLI or a
 * server package are neither, and a nudge on every one of them teaches the model
 * to skip the line it needs to read.
 */

/**
 * What a browser can be asked to show. `.ts` and `.tsx` are here because a
 * component and a build script share an extension; whether the project has a
 * `launch.json` is what decides between them.
 */
const PREVIEWABLE = new Set([
  ".astro",
  ".css",
  ".htm",
  ".html",
  ".hbs",
  ".js",
  ".jsx",
  ".less",
  ".mjs",
  ".sass",
  ".scss",
  ".svelte",
  ".ts",
  ".tsx",
  ".vue",
])

export function previewable(filePath: string) {
  return PREVIEWABLE.has(path.extname(filePath).toLowerCase())
}

const STALE = (ids: string) =>
  [
    "<system-reminder>",
    `A preview is running (${ids}) and is now showing code older than this edit. If this change is`,
    "observable in it, reload with preview_eval when the project has no hot reload, then read",
    "preview_console_logs before you look at anything else. Do not report this done on the strength",
    "of the edit alone.",
    "</system-reminder>",
  ].join("\n")

const NONE = [
  "<system-reminder>",
  "No preview is running. If this change is observable in a browser, call preview_start and verify it",
  "yourself rather than describing what it should do -- see <preview_tools>. If the change is not",
  "something a page can show, ignore this.",
  "</system-reminder>",
].join("\n")

export type Input = {
  /** Off when the tool suite is not registered; there is nothing to advise calling. */
  readonly enabled: boolean
  /** The session, which is how `PreviewState` scopes a preview to its owner. */
  readonly owner: string
  /**
   * Everything the call wrote. A list because `apply_patch` writes a batch, and
   * one reminder covers the batch -- a previewable file anywhere in it is reason
   * enough to look, and repeating the line per file would only crowd the output.
   */
  readonly files: readonly string[]
  readonly directory: string
  /** Passed in rather than pulled from context, so this needs no service of its own. */
  readonly exists: (filepath: string) => Effect.Effect<boolean>
}

export const line = Effect.fn("PreviewNudge.line")(function* (input: Input) {
  if (!input.enabled) return undefined
  if (!input.files.some(previewable)) return undefined

  const running = PreviewState.owned(input.owner)
  if (running.length > 0) return STALE(running.map((preview) => preview.id).join(", "))

  // Only now worth two stat calls: nothing is running, so the question is whether
  // this project even declares something `preview_start` could run.
  for (const relative of PreviewLaunch.FILENAMES) {
    if (yield* input.exists(path.join(input.directory, relative))) return NONE
  }
  return undefined
})

export * as PreviewNudge from "./nudge"
