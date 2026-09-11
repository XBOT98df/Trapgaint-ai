/**
 * Whether a newly detected local server should open the preview by itself.
 *
 * The session already knows where the app is running — `preview-server` reads it out of
 * what the agent's own commands printed — so making the reader go and click the rail icon
 * is asking them to tell us something we have. The first time a session prints an address,
 * the window opens on it.
 *
 * The care is all in "the first time". A dev server reprints its address on every hot
 * reload and again when it restarts, so the same origin arrives here many times over a
 * session; reopening a window the reader just closed is worse than never opening it. So a
 * decision is taken once per session-and-origin and then remembered, whichever way it went.
 *
 * That last part is why a declined reveal is still recorded. The rail holds one window at a
 * time, so opening the preview closes the terminal or the changes list the reader is
 * watching. When one of those is up we stand down — but if we left the origin unrecorded,
 * the moment they closed that window the preview would spring open in its place, which is
 * the same theft one beat later. The chance is spent either way.
 *
 * Nothing here touches the store or the DOM, so the rule can be tested on its own.
 */
export type PreviewRevealInput = {
  /** The newest detected address's origin, or nothing while the session has none. */
  origin: string | undefined
  /** Identity of the session it was seen in, so two sessions each get their own reveal. */
  session: string
  /** Whether the viewport is wide enough to hold a window at all. */
  desktop: boolean
  /**
   * Whether a rail window is already up. Opening the preview would close it, so a reveal
   * stands down — the reader can still open it from the rail.
   */
  occupied: boolean
  /** Keys already decided, from a previous call. */
  seen: ReadonlySet<string>
}

export type PreviewRevealDecision = {
  /** Open the preview window now. */
  reveal: boolean
  /** The key to add to `seen`, when this call decided something worth remembering. */
  record?: string
}

/** The key one reveal decision is remembered under. */
export function previewRevealKey(session: string, origin: string) {
  return `${session} ${origin}`
}

export function previewReveal(input: PreviewRevealInput): PreviewRevealDecision {
  const origin = input.origin
  if (!origin) return { reveal: false }

  /* Not a decision, just no room yet: a narrow window has nowhere to put the card. Left
     unrecorded so widening the window still gets the reveal. */
  if (!input.desktop) return { reveal: false }

  const key = previewRevealKey(input.session, origin)
  if (input.seen.has(key)) return { reveal: false }

  if (input.occupied) return { reveal: false, record: key }
  return { reveal: true, record: key }
}
