/** When the reader scrolls up into the transcript, older messages are paged in ahead of them so
 *  the history reads as one continuous list rather than a series of "load more" stops. The
 *  request fires off the scroll position alone, which makes it a feedback loop: paging changes
 *  the position that decides whether to page again.
 *
 *  The loop closes as long as a page actually carries the reader away from the top edge. When it
 *  does not — a prepend that lands uncompensated, a page of rows too short to fill the scroller,
 *  a correction still writing `scrollTop` — the position stays inside the trigger zone and the
 *  transcript pages itself all the way back to its first message, blanking the viewport for as
 *  long as that takes. These predicates bound that: automatic paging gets a small burst, and
 *  earns another one only once the reader has actually left the zone.
 *
 *  Kept apart from the page so the loop can be reasoned about — and tested — without a scroller,
 *  a session, or a server. */

/** How close to the top of the scroller the reader has to be for the next page to belong on
 *  screen. Roughly a row's worth of slack, so the request is in flight before the reader
 *  arrives rather than after they have already hit the edge. */
export const historyTopThreshold = 200

/** How many pages one visit to the top zone may pull in. A page that lands correctly moves the
 *  reader out of the zone, which resets the count, so this only ever bites when paging has
 *  stopped moving the reader — the runaway. Three is enough to fill a tall scroller from a
 *  couple of short pages. */
export const historyBurstLimit = 3

/** How long a spent burst stays spent. The runaway it guards against is a tight one — dozens of
 *  pages inside a second, driven by scroll events the app raised itself — so a budget that has sat
 *  untouched for this long was not part of one.
 *
 *  Without the decay the budget is only ever refilled by {@link leftHistoryTop}, which asks the
 *  reader to get more than {@link historyTopThreshold} from the top. A reader whose transcript
 *  keeps them inside that band cannot meet it, and paging stops for the rest of the session: they
 *  scroll up, hit a wall, and no more history ever arrives. That failure is silent and permanent,
 *  where the failure this bounds is loud and self-limiting, so the decay errs towards paging.
 *
 *  Deliberately not keyed off the gesture window: `handleListScroll` extends that window from
 *  scroll events, including the ones the anchor correction raises by writing `scrollTop`, so a
 *  correction can hold a gesture open for as long as it runs. Wall-clock cannot be gamed that way. */
export const historyBurstDecayMs = 1500

export type HistoryPagingPosition = {
  /** The reader is parked somewhere other than the live bottom of the transcript. */
  userScrolled: boolean
  /** `undefined` when there is no scroller yet, which is never a reason to page. */
  scrollTop: number | undefined
  threshold?: number
}

/** True while the reader is parked in history, close enough to the top for the next page. */
export function isNearHistoryTop(input: HistoryPagingPosition): boolean {
  if (!input.userScrolled) return false
  if (input.scrollTop === undefined) return false
  return input.scrollTop < (input.threshold ?? historyTopThreshold)
}

/** True once the reader has left the trigger zone, which is what earns a fresh burst. A reader
 *  who is following the bottom again has left it too. */
export function leftHistoryTop(input: HistoryPagingPosition): boolean {
  if (!input.userScrolled) return true
  if (input.scrollTop === undefined) return false
  return input.scrollTop >= (input.threshold ?? historyTopThreshold)
}

export type HistoryPagingRequest = HistoryPagingPosition & {
  /** A request for this session is already in flight. */
  requesting: boolean
  /** The timeline reports a load in progress, including one this page did not start. */
  loading: boolean
  /** Pages already served on this visit to the trigger zone. */
  burst: number
  limit?: number
}

/** Whether a scroll event should turn into a request for the next page of history. */
export function shouldRequestHistory(input: HistoryPagingRequest): boolean {
  if (input.requesting || input.loading) return false
  if (!isNearHistoryTop(input)) return false
  return input.burst < (input.limit ?? historyBurstLimit)
}

export type HistoryPagingContinuation = HistoryPagingPosition & {
  /** The request that just finished actually added messages. */
  grew: boolean
  /** The server has more history behind what just arrived. */
  more: boolean
  burst: number
  limit?: number
}

/** Whether a page that just landed should immediately be followed by another. Distinct from
 *  {@link shouldRequestHistory} only in what it already knows: no request can be in flight, and
 *  the page's own outcome is in hand. */
export function shouldContinueHistory(input: HistoryPagingContinuation): boolean {
  if (!input.grew || !input.more) return false
  if (!isNearHistoryTop(input)) return false
  return input.burst < (input.limit ?? historyBurstLimit)
}

/** The burst counter, scoped to a session so switching sessions does not inherit a spent budget.
 *  Mutable and deliberately not reactive: it is read and written inside scroll handling, where a
 *  signal write per scroll event would schedule a render per scroll event.
 *
 *  `now` is injectable so the decay can be tested without waiting for it. */
export function createHistoryBurst(now: () => number = Date.now) {
  let count = 0
  let key: string | undefined
  let servedAt = 0
  const stale = () => count !== 0 && now() - servedAt >= historyBurstDecayMs
  return {
    /** Pages served on the current visit to the trigger zone, for `key`. */
    count(sessionKey: string) {
      if (key !== sessionKey) {
        key = sessionKey
        count = 0
        return count
      }
      if (stale()) count = 0
      return count
    },
    serve(sessionKey: string) {
      // A page for another session is a new visit, not a continuation of this one's budget.
      if (key !== sessionKey) count = 0
      key = sessionKey
      count += 1
      servedAt = now()
    },
    /** Called with the live position on every scroll event: leaving the zone earns a new burst. */
    observe(sessionKey: string, position: HistoryPagingPosition) {
      if (key !== sessionKey) {
        key = sessionKey
        count = 0
        return
      }
      if (count === 0) return
      if (leftHistoryTop(position) || stale()) count = 0
    },
  }
}
