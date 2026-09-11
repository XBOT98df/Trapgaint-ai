import { describe, expect, test } from "bun:test"
import type { SessionV2Info } from "@trapgaint-ai/sdk/v2/client"
import {
  applyHomeSessionEvent,
  appendHomeSessionEvent,
  HOME_V2_SESSION_PAGE_LIMIT,
  loadHomeSessionIndex,
  homeSessionEventConfirmed,
  homeSessionEventID,
  homeSessionIndexSessions,
  homeSessionIndexRefresh,
  parseHomeSessionIndex,
  retainHomeSessions,
  retireConfirmedEvents,
} from "./home-session-index"

const session = (input: {
  id: string
  directory?: string
  parentID?: string
  archived?: number
  updated?: number
}) => ({
  id: input.id,
  parentID: input.parentID,
  projectID: "project",
  cost: 0,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: 1, updated: input.updated ?? 1, archived: input.archived },
  title: input.id,
  location: { directory: input.directory ?? "/project" },
})

describe("Home V2 session index", () => {
  test("loads the Home index with one global V2 request", async () => {
    const calls: unknown[] = []
    const result = await loadHomeSessionIndex(async (input) => {
      calls.push(input)
      return { data: { data: [session({ id: "root" })], cursor: {} } }
    })

    expect(result.sessions).toHaveLength(1)
    expect(calls).toEqual([{ limit: HOME_V2_SESSION_PAGE_LIMIT, order: "desc" }])
  })

  test("loads subsequent pages until the session index is complete", async () => {
    const calls: unknown[] = []
    const controller = new AbortController()
    const result = await loadHomeSessionIndex(
      async (input, options) => {
        calls.push({ input, signal: options.signal })
        if (!("cursor" in input)) {
          return {
            data: {
              data: Array.from({ length: HOME_V2_SESSION_PAGE_LIMIT }, (_, index) =>
                session({ id: `page-1-${index}` }),
              ),
              cursor: { next: "next-page" },
            },
          }
        }
        return { data: { data: [session({ id: "page-2" })], cursor: {} } }
      },
      0,
      controller.signal,
    )

    expect(result.sessions).toHaveLength(HOME_V2_SESSION_PAGE_LIMIT + 1)
    expect(calls).toEqual([
      { input: { limit: HOME_V2_SESSION_PAGE_LIMIT, order: "desc" }, signal: controller.signal },
      {
        input: { limit: HOME_V2_SESSION_PAGE_LIMIT, order: "desc", cursor: "next-page" },
        signal: controller.signal,
      },
    ])
  })

  test("maps visible roots to Home session summaries", () => {
    const activeNull = {
      ...session({ id: "active-null", updated: 20 }),
      time: { created: 1, updated: 20, archived: null },
    } as unknown as SessionV2Info
    const result = parseHomeSessionIndex([
      session({ id: "root", updated: 30 }),
      activeNull,
      session({ id: "child", parentID: "root", updated: 40 }),
      session({ id: "archived", archived: 50, updated: 50 }),
    ])

    expect(result).toEqual([
      expect.objectContaining({
        id: "root",
        slug: "root",
        version: "",
        directory: "/project",
        projectID: "project",
        title: "root",
        time: { created: 1, updated: 30 },
      }),
      expect.objectContaining({
        id: "active-null",
        time: { created: 1, updated: 20, archived: null },
      }),
    ])
  })

  test("preserves the per-directory Home retention limit", () => {
    const now = 10 * 60 * 60 * 1000
    const sessions = Array.from({ length: 80 }, (_, index) => ({
      ...parseHomeSessionIndex([session({ id: `session-${index}`, updated: index + 1 })])[0],
      directory: index % 2 === 0 ? "/one" : "/two",
    }))

    const retained = retainHomeSessions(sessions, 10, now)
    expect(retained.filter((item) => item.directory === "/one")).toHaveLength(10)
    expect(retained.filter((item) => item.directory === "/two")).toHaveLength(10)
  })

  test("replays session events over the loaded index", () => {
    const initial = parseHomeSessionIndex([session({ id: "old" })])
    const created = { ...initial[0], id: "new", slug: "new", title: "new", time: { created: 2, updated: 2 } }

    const afterCreate = applyHomeSessionEvent(initial, {
      type: "session.created",
      properties: { sessionID: created.id, info: created },
    })
    expect(
      applyHomeSessionEvent(afterCreate, {
        type: "session.deleted",
        properties: { sessionID: initial[0]!.id, info: initial[0]! },
      }),
    ).toEqual([created])
  })

  test("applies only events newer than the index baseline", () => {
    const initial = parseHomeSessionIndex([session({ id: "old" })])
    const stale = { ...initial[0], title: "stale" }
    const current = { ...initial[0], title: "current" }
    const first = appendHomeSessionEvent(undefined, {
      type: "session.updated",
      properties: { sessionID: stale.id, info: stale },
    })
    const events = appendHomeSessionEvent(first, {
      type: "session.updated",
      properties: { sessionID: current.id, info: current },
    })

    expect(homeSessionIndexSessions({ sessions: initial, eventSequence: 1 }, events)[0]?.title).toBe("current")
  })

  test("surfaces an optimistic created session before the index has loaded", () => {
    const created = parseHomeSessionIndex([session({ id: "fresh" })])[0]!
    const events = appendHomeSessionEvent(undefined, {
      type: "session.created",
      properties: { sessionID: created.id, info: created },
    })

    // index undefined (first fetch not yet resolved) must still show the new row.
    expect(homeSessionIndexSessions(undefined, events).map((item) => item.id)).toEqual(["fresh"])
  })

  test("keeps an optimistic created session until a fetch confirms it", () => {
    const created = parseHomeSessionIndex([session({ id: "fresh", updated: 5 })])[0]!
    const events = appendHomeSessionEvent(undefined, {
      type: "session.created",
      properties: { sessionID: created.id, info: created },
    })

    // A refetch whose server snapshot predates the create must not retire the event…
    const staleFetch = parseHomeSessionIndex([session({ id: "other" })])
    const retained = retireConfirmedEvents(events, staleFetch)
    expect(retained.entries).toHaveLength(1)
    // …so it stays overlaid on the fresh (but incomplete) index.
    expect(homeSessionIndexSessions({ sessions: staleFetch, eventSequence: 0 }, retained).map((s) => s.id)).toContain(
      "fresh",
    )

    // Once the server list carries the session, the event is retired (no double row).
    const caughtUp = parseHomeSessionIndex([session({ id: "other" }), session({ id: "fresh", updated: 5 })])
    expect(retireConfirmedEvents(events, caughtUp).entries).toHaveLength(0)
  })

  test("confirms events only when the fetched list agrees", () => {
    const created = parseHomeSessionIndex([session({ id: "s", updated: 10 })])[0]!
    const createdEvent = { type: "session.created" as const, properties: { sessionID: "s", info: created } }
    // A staler server row (fetch predates the mutation) is not yet a confirmation.
    expect(homeSessionEventConfirmed(createdEvent, parseHomeSessionIndex([session({ id: "s", updated: 4 })]))).toBe(false)
    expect(homeSessionEventConfirmed(createdEvent, parseHomeSessionIndex([session({ id: "s", updated: 10 })]))).toBe(
      true,
    )

    const deletedEvent = { type: "session.deleted" as const, properties: { sessionID: "s", info: created } }
    expect(homeSessionEventConfirmed(deletedEvent, parseHomeSessionIndex([session({ id: "s" })]))).toBe(false)
    expect(homeSessionEventConfirmed(deletedEvent, [])).toBe(true)
  })

  test("refetches after reconnect, disposal, and session moves", () => {
    expect(homeSessionIndexRefresh("server.connected", false)).toEqual({ connected: true, refetch: false })
    expect(homeSessionIndexRefresh("server.connected", true)).toEqual({ connected: true, refetch: true })
    expect(homeSessionIndexRefresh("global.disposed", true).refetch).toBe(true)
    expect(homeSessionIndexRefresh("session.next.moved", true).refetch).toBe(true)
  })
})

describe("Home session event log growth", () => {
  const row = (id: string, updated: number) => parseHomeSessionIndex([session({ id, updated })])[0]!

  test("a streaming session supersedes its own entry instead of appending one per event", () => {
    // A streaming session emits session.updated continuously. Appending each one grew the
    // log for the lifetime of the app, and every sidebar recompute replayed all of it.
    let events = appendHomeSessionEvent(undefined, {
      type: "session.created",
      properties: { sessionID: "s", info: row("s", 1) },
    })
    for (let updated = 2; updated <= 50; updated++) {
      events = appendHomeSessionEvent(events, {
        type: "session.updated",
        properties: { sessionID: "s", info: row("s", updated) },
      })
    }

    expect(events.entries).toHaveLength(1)
    // The surviving entry is the newest, and its sequence still outranks any index baseline.
    expect(events.sequence).toBe(50)
    expect(events.entries[0]!.sequence).toBe(50)
    expect(homeSessionIndexSessions(undefined, events).map((item) => item.time.updated)).toEqual([50])
  })

  test("coalescing is per session, so unrelated sessions keep their own entries", () => {
    const first = appendHomeSessionEvent(undefined, {
      type: "session.updated",
      properties: { sessionID: "a", info: row("a", 1) },
    })
    const second = appendHomeSessionEvent(first, {
      type: "session.updated",
      properties: { sessionID: "b", info: row("b", 2) },
    })
    const third = appendHomeSessionEvent(second, {
      type: "session.updated",
      properties: { sessionID: "a", info: row("a", 3) },
    })

    expect(third.entries.map((entry) => homeSessionEventID(entry.event))).toEqual(["b", "a"])
    expect(homeSessionIndexSessions(undefined, third).map((item) => item.id)).toEqual(["b", "a"])
  })

  test("a later delete supersedes the create it cancels", () => {
    const created = appendHomeSessionEvent(undefined, {
      type: "session.created",
      properties: { sessionID: "s", info: row("s", 1) },
    })
    const deleted = appendHomeSessionEvent(created, {
      type: "session.deleted",
      properties: { sessionID: "s", info: row("s", 1) },
    })

    expect(deleted.entries).toHaveLength(1)
    expect(homeSessionIndexSessions(undefined, deleted)).toEqual([])
  })
})

describe("Home session events with a partial payload", () => {
  // The log is fed straight from the event stream, and the wire carries `sessionID` and
  // `info` independently of the published SDK type. Reading either one blindly used to
  // throw inside the sidebar's memo, which aborts the Solid update and freezes the
  // rendered list until a reload — the "stuck sidebar" symptom.
  const existing = parseHomeSessionIndex([session({ id: "s", updated: 5 })])

  test("resolves the session id from either wire field", () => {
    expect(homeSessionEventID({ type: "session.updated", properties: { info: existing[0]! } })).toBe("s")
    expect(homeSessionEventID({ type: "session.updated", properties: { sessionID: "s" } })).toBe("s")
    expect(homeSessionEventID({ type: "session.updated", properties: {} })).toBeUndefined()
  })

  test("an event naming no session is a no-op and never pins the log", () => {
    const event = { type: "session.updated" as const, properties: {} }
    expect(applyHomeSessionEvent(existing, event)).toBe(existing)
    expect(homeSessionEventConfirmed(event, existing)).toBe(true)
    expect(retireConfirmedEvents(appendHomeSessionEvent(undefined, event), existing).entries).toHaveLength(0)
  })

  test("a payload-less delete still removes the row it names", () => {
    const event = { type: "session.deleted" as const, properties: { sessionID: "s" } }
    expect(applyHomeSessionEvent(existing, event)).toEqual([])
    expect(homeSessionEventConfirmed(event, existing)).toBe(false)
    expect(homeSessionEventConfirmed(event, [])).toBe(true)
  })

  test("a payload-less update leaves the row alone rather than blanking it", () => {
    const event = { type: "session.updated" as const, properties: { sessionID: "s" } }
    expect(applyHomeSessionEvent(existing, event)).toEqual(existing)
    // Nothing was applied, so there is nothing a fetch could confirm: retire it at once.
    expect(homeSessionEventConfirmed(event, existing)).toBe(true)
  })

  test("a payload with no time block does not throw", () => {
    const info = { ...existing[0]!, time: undefined } as unknown as (typeof existing)[number]
    const event = { type: "session.updated" as const, properties: { sessionID: "s", info } }
    expect(applyHomeSessionEvent(existing, event)).toEqual([info])
    expect(() => homeSessionEventConfirmed(event, existing)).not.toThrow()
  })
})
