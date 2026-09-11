/* Where a terminal card's output was left. A running command keeps printing after the
   reader opens the card, and the body is a 240px window: without following it, the
   output they are waiting for lands below the fold. Following stops the moment they
   scroll up to read something, and resumes if they scroll back to the bottom.

   The offsets outlive the element because the card is rebuilt underneath them — a
   lone tool row promoted into a context group mid-run tears the body down and mounts
   a new one, and a body that came back scrolled to the top would read as the output
   jumping. */
export type TerminalView = { scrollTop: number; clientHeight: number; scrollHeight: number }
export type TerminalScrollState = { top: number; follow: boolean }

export const TERMINAL_SCROLL_SLACK = 8
export const TERMINAL_SCROLL_LIMIT = 200

const offsets = new Map<string, TerminalScrollState>()

export function terminalAtBottom(view: TerminalView, slack = TERMINAL_SCROLL_SLACK) {
  return view.scrollHeight - view.clientHeight - view.scrollTop <= slack
}

// A card opened while its command is still running starts pinned to the newest line;
// one opened after it finished starts at the top, where the output begins.
export function readTerminalScroll(id: string | undefined, running: boolean): TerminalScrollState {
  const stored = id === undefined ? undefined : offsets.get(id)
  return stored ?? { top: running ? Number.POSITIVE_INFINITY : 0, follow: running }
}

export function writeTerminalScroll(id: string | undefined, state: TerminalScrollState) {
  if (id === undefined) return
  offsets.delete(id)
  offsets.set(id, state)
  if (offsets.size > TERMINAL_SCROLL_LIMIT) offsets.delete(offsets.keys().next().value!)
}

// The offset to apply after output arrived: the bottom while following, and nothing
// at all otherwise, so a reader who scrolled up keeps their place.
export function terminalFollowTop(view: TerminalView, follow: boolean) {
  if (!follow) return undefined
  const bottom = Math.max(0, view.scrollHeight - view.clientHeight)
  if (view.scrollTop === bottom) return undefined
  return bottom
}

export function clearTerminalScroll() {
  offsets.clear()
}
