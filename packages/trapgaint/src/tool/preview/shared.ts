import { Effect } from "effect"
import { PreviewState } from "./state"
import type { Tool } from "../tool"

/** Shared plumbing for the preview tools: finding the page a call is about. */

export type Metadata = {
  serverId?: string
  origin?: string
  previews?: number
  [key: string]: unknown
}

/**
 * Resolves the preview a call is about.
 *
 * `serverId` is optional and defaults to the only running preview, because a
 * session almost always has exactly one and threading the id through every call
 * is friction with no safety benefit. It becomes required the moment there are
 * two, where guessing would be wrong.
 */
export const resolve = Effect.fn("Preview.resolve")(function* (ctx: Tool.Context<any>, serverID?: string) {
  const mine = PreviewState.owned(ctx.sessionID)
  if (serverID) {
    const found = PreviewState.lookup(ctx.sessionID, serverID)
    if (found) return found
    throw new Error(
      `No preview "${serverID}". It was never started, it was stopped, or it belongs to another session.\n\n${PreviewState.listing(ctx.sessionID)}`,
    )
  }
  if (mine.length === 1) return mine[0]!
  if (mine.length === 0) throw new Error("No preview is running. Start one with preview_start first.")
  throw new Error(`Pass a serverId — this session has ${mine.length} previews.\n\n${PreviewState.listing(ctx.sessionID)}`)
})

/** Every preview result carries enough for the UI to label it without a second lookup. */
export function common(preview: { id: string; origin: string; owner: string }) {
  return {
    serverId: preview.id,
    origin: preview.origin,
    previews: PreviewState.owned(preview.owner).length,
  }
}

export * as PreviewShared from "./shared"
