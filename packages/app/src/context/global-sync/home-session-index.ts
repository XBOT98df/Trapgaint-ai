import type { Event, Session, SessionV2Info, V2SessionListResponse } from "@trapgaint-ai/sdk/v2/client"
import { queryOptions, type QueryClient } from "@tanstack/solid-query"
import { sessionUpdatedAt, trimSessions } from "./session-trim"
import { pathKey } from "@/utils/path-key"

export const HOME_V2_SESSION_PAGE_LIMIT = 5_000

export type HomeSessionEvent = {
  type: "session.created" | "session.updated" | "session.deleted"
  // Both fields are optional on the wire depending on the protocol the server speaks, and
  // this log is fed straight from the event stream: a row that reads either one blindly
  // would throw inside the sidebar's memo and freeze the whole list until the next reload.
  properties: { sessionID?: string; info?: Session }
}
export type HomeSessionEvents = {
  sequence: number
  entries: Array<{ sequence: number; event: HomeSessionEvent }>
}
export type HomeSessionIndex = {
  sessions: Session[]
  eventSequence: number
}

export const homeSessionIndexKey = (server: string) => ["home", "session-index", server] as const
export const homeSessionEventsKey = (server: string) => ["home", "session-events", server] as const

// Which session a live event is about. The wire carries both `sessionID` and `info`, but
// only `info` is in the published SDK type, so neither can be assumed on its own.
export function homeSessionEventID(event: HomeSessionEvent) {
  return event.properties.info?.id ?? event.properties.sessionID
}

type HomeSessionPage = { data?: V2SessionListResponse }

export async function loadHomeSessionIndex(
  list: (
    input: { limit: number; order: "desc"; cursor?: string },
    options: { signal?: AbortSignal },
  ) => Promise<HomeSessionPage>,
  eventSequence = 0,
  signal?: AbortSignal,
) {
  const data: SessionV2Info[] = []
  let cursor: string | undefined

  for (;;) {
    const response = await list(
      {
        limit: HOME_V2_SESSION_PAGE_LIMIT,
        order: "desc",
        ...(cursor ? { cursor } : {}),
      },
      { signal },
    )
    const page = response.data!
    data.push(...page.data)
    if (page.data.length < HOME_V2_SESSION_PAGE_LIMIT || !page.cursor.next)
      return { sessions: parseHomeSessionIndex(data), eventSequence }
    cursor = page.cursor.next
  }
}

// One entry per session, not one per event. A streaming session emits `session.updated`
// continuously (title, cost, tokens), and only its latest state can ever be rendered, so
// appending each one would grow the log for as long as the app stays open and make every
// sidebar recompute replay it. Superseding keeps the log the size of the session list.
export function appendHomeSessionEvent(current: HomeSessionEvents | undefined, event: HomeSessionEvent) {
  const sequence = (current?.sequence ?? 0) + 1
  const id = homeSessionEventID(event)
  const entries = (current?.entries ?? []).filter((entry) => !id || homeSessionEventID(entry.event) !== id)
  return {
    sequence,
    entries: [...entries, { sequence, event }],
  }
}

// A fetched index "confirms" an optimistic event once the server list agrees with
// it, so the event can be retired from the live log. Until then the event is kept
// and re-overlaid on every fetch — that is what stops a refetch whose snapshot
// predates a just-created session (or whose server store hasn't indexed it yet)
// from wiping the optimistic row back out until the next full app refresh.
export function homeSessionEventConfirmed(event: HomeSessionEvent, sessions: Session[]) {
  const info = event.properties.info
  const id = homeSessionEventID(event)
  // An event that names no session can never be confirmed against a list, and keeping it
  // would pin it in the log forever, so retire it immediately.
  if (!id) return true
  // A create/update with no payload applies nothing, so there is nothing for a fetch to
  // confirm; keeping it would pin it in the log forever.
  if (event.type !== "session.deleted" && !info) return true
  const match = sessions.find((session) => session.id === id)
  // Deletions, and creations/updates for rows the Home list never shows (children,
  // archived), are confirmed the moment the fetched list no longer carries them.
  if (event.type === "session.deleted" || !info || info.parentID || typeof info.time?.archived === "number")
    return !match
  // A create/update is confirmed once the fetched row is at least as fresh as the
  // optimistic one; a staler server row means the fetch predates our mutation.
  return !!match && eventUpdatedAt(match) >= eventUpdatedAt(info)
}

// `sessionUpdatedAt` assumes a `time` block, which every stored session has. This log is
// fed from the wire, so treat a row without one as maximally stale instead of throwing.
function eventUpdatedAt(session: Session) {
  if (!session.time) return 0
  return sessionUpdatedAt(session)
}

export function retireConfirmedEvents(
  events: HomeSessionEvents | undefined,
  sessions: Session[],
): HomeSessionEvents {
  return {
    sequence: events?.sequence ?? 0,
    entries: (events?.entries ?? []).filter((entry) => !homeSessionEventConfirmed(entry.event, sessions)),
  }
}

export function homeSessionIndexSessions(index: HomeSessionIndex | undefined, events: HomeSessionEvents | undefined) {
  // Overlay the live log even before the index has loaded, so an optimistic
  // session.created surfaces immediately instead of waiting for the first fetch.
  const base = index?.sessions ?? []
  const baseline = index?.eventSequence ?? 0
  return (events?.entries ?? [])
    .filter((entry) => entry.sequence > baseline)
    .reduce((sessions, entry) => applyHomeSessionEvent(sessions, entry.event), base)
}

export function homeSessionIndexRefresh(event: Event["type"], connected: boolean) {
  if (event === "server.connected") return { connected: true, refetch: connected }
  return {
    connected,
    refetch: event === "global.disposed" || event === "session.next.moved",
  }
}

export function createHomeSessionIndexCache(queryClient: QueryClient, server: string) {
  const indexKey = homeSessionIndexKey(server)
  const eventsKey = homeSessionEventsKey(server)
  let connected = false

  return {
    indexKey,
    eventsKey,
    reconcile(sessions: Session[]) {
      // After a fetch, drop the optimistic events the server list now confirms and
      // keep the rest so they stay overlaid on the fresh index.
      queryClient.setQueryData<HomeSessionEvents>(eventsKey, (current) => retireConfirmedEvents(current, sessions))
    },
    sessions(index: HomeSessionIndex | undefined, events: HomeSessionEvents | undefined) {
      return homeSessionIndexSessions(index, events)
    },
    apply(event: HomeSessionEvent) {
      // Always record the event in the live log rather than folding it into the
      // index: the log is the durable optimistic layer, and `sessions()` overlays
      // it on top of whatever the index currently holds (even nothing yet). This
      // is what keeps a freshly created session visible in the sidebar without a
      // manual app refresh, and stops a racing refetch from erasing it.
      //
      // This only reaches the sidebar because the app has exactly one QueryClient
      // (see the ServerShell comment in app.tsx): the log is a cache entry, so a
      // second client below this one would give the sidebar a different entry under
      // the same key and every write here would go unobserved.
      queryClient.setQueryData<HomeSessionEvents>(eventsKey, (current) => appendHomeSessionEvent(current, event))
    },
    refresh(event: Event["type"]) {
      const result = homeSessionIndexRefresh(event, connected)
      connected = result.connected
      if (!result.refetch) return
      void queryClient.refetchQueries({ queryKey: indexKey, exact: true, type: "active" })
    },
  }
}

export type HomeSessionIndexCache = ReturnType<typeof createHomeSessionIndexCache>
export type HomeSessionList = Parameters<typeof loadHomeSessionIndex>[0]

// The event log is a cache entry rather than a subscription so every observer of
// one server sees the same live session stream. Only createHomeSessionIndexCache
// writes to it, from the server event listener.
export function homeSessionEventsQuery(cache: HomeSessionIndexCache) {
  return queryOptions({
    queryKey: cache.eventsKey,
    queryFn: async (): Promise<HomeSessionEvents> => ({ sequence: 0, entries: [] }),
    initialData: { sequence: 0, entries: [] } satisfies HomeSessionEvents,
    enabled: false,
  })
}

// Shared so multiple consumers of one server's index cannot register conflicting
// fetchers for the same query key.
export function homeSessionIndexQuery(cache: HomeSessionIndexCache, list: HomeSessionList | undefined) {
  return queryOptions({
    queryKey: cache.indexKey,
    enabled: !!list,
    queryFn: async ({ signal }): Promise<HomeSessionIndex> => {
      if (!list) return { sessions: [], eventSequence: 0 }
      const index = await loadHomeSessionIndex(list, 0, signal)
      // Retire the events this fresh list confirms; the survivors stay in the log
      // and overlay on top of the index (baseline 0 keeps every survivor applied).
      cache.reconcile(index.sessions)
      return { sessions: index.sessions, eventSequence: 0 }
    },
    retry: false,
    staleTime: 30_000,
    refetchOnMount: true,
    refetchOnReconnect: true,
  })
}

// TODO(v2): This deliberately dumb full-table scan is necessary because the
// current V2 API orders by creation time and cannot filter roots, archives, or
// multiple directories. A bounded page could omit an old session updated today.
// Once released, use client.v2.project.list() and client.v2.session.list({
// parentID: null, order: "desc" }), then remove this adapter and its V1 fields.
export function parseHomeSessionIndex(sessions: SessionV2Info[]): Session[] {
  return sessions.flatMap((item) => {
    if (item.parentID || typeof item.time.archived === "number") return []
    return [toLegacySummary(item)]
  })
}

export function retainHomeSessions(sessions: Session[], limit: number, now: number) {
  const grouped = Map.groupBy(sessions, (session) => pathKey(session.directory))
  return [...grouped.values()].flatMap((items) => trimSessions(items, { limit, permission: {}, now }))
}

export function applyHomeSessionEvent(sessions: Session[], event: HomeSessionEvent) {
  const info = event.properties.info
  const id = homeSessionEventID(event)
  // Nothing to apply for an event that names no session; folding it in blindly used to
  // throw here, and a throw inside the sidebar's memo aborts the update and leaves the
  // previously rendered list frozen until the next reload.
  if (!id) return sessions
  const index = sessions.findIndex((session) => session.id === id)
  // A delete, or a row the Home list never shows (child, archived), removes the entry.
  if (event.type === "session.deleted" || (info && (info.parentID || typeof info.time?.archived === "number"))) {
    if (index === -1) return sessions
    return sessions.toSpliced(index, 1)
  }
  if (event.type !== "session.created" && event.type !== "session.updated") return sessions
  // A create/update with no payload carries nothing to merge. Leaving the list untouched
  // is the only safe reading: treating it as a removal would blank a live row.
  if (!info) return sessions
  if (index === -1) return [...sessions, info]
  return sessions.with(index, info)
}

function toLegacySummary(session: SessionV2Info): Session {
  return {
    id: session.id,
    slug: session.id,
    projectID: session.projectID,
    workspaceID: session.location.workspaceID,
    directory: session.location.directory,
    path: session.subpath,
    parentID: session.parentID,
    cost: session.cost,
    tokens: session.tokens,
    title: session.title,
    agent: session.agent,
    model: session.model,
    version: "",
    time: session.time,
  }
}
