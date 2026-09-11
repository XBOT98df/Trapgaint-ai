import { describe, expect, test } from "bun:test"
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/solid-query"
import { createComponent, createMemo, createRoot } from "solid-js"
import type { Session } from "@trapgaint-ai/sdk/v2/client"
import {
  createHomeSessionIndexCache,
  homeSessionEventsQuery,
  homeSessionIndexQuery,
  retainHomeSessions,
} from "@/context/global-sync/home-session-index"
import { compareSessionTime } from "@/pages/layout/helpers"
import { pathKey } from "@/utils/path-key"

/**
 * The sidebar's session list, wired the way `new-sidebar.tsx` wires it: two live queries
 * over one home-session cache, a memo that overlays the event log on the fetched index,
 * and the same grouping the rendered column does. A session created from "+" reaches the
 * column through the event log alone, because the fetched page predates it.
 */
const SESSION_LIMIT = 12
const DIRECTORY = "/repo"

const info = (id: string, updated: number, directory = DIRECTORY): Session =>
  ({
    id,
    slug: id,
    projectID: "p",
    directory,
    title: id,
    version: "",
    time: { created: updated, updated },
  }) as unknown as Session

const page = (sessions: Session[]) => ({
  data: {
    data: sessions.map((session) => ({
      id: session.id,
      projectID: session.projectID,
      title: session.title,
      time: session.time,
      location: { directory: session.directory },
    })),
    cursor: {},
  },
})

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const settle = async () => {
  for (let i = 0; i < 6; i++) await tick()
}

/** `projectGroups()` from new-sidebar.tsx, over one opened project. */
const groups = (sessions: Session[], worktree: string) => {
  const byDirectory = new Map([[pathKey(worktree), worktree] as const])
  const result = new Map([[pathKey(worktree), { directory: worktree, sessions: [] as Session[] }]])
  for (const session of sessions) {
    const directory = byDirectory.get(pathKey(session.directory)) ?? session.directory
    const key = pathKey(directory)
    const group = result.get(key) ?? { directory, sessions: [] as Session[] }
    if (group.sessions.length < SESSION_LIMIT) group.sessions.push(session)
    result.set(key, group)
  }
  return [...result.values()]
}

/** Mounts the sidebar's two queries and its memo, and reports what the column would render. */
function mountSidebar(list: (input: unknown, options: unknown) => Promise<unknown>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const cache = createHomeSessionIndexCache(client, "server-1")
  let read: () => Session[] = () => []
  let indexError: () => unknown = () => undefined

  const dispose = createRoot((dispose) => {
    createComponent(QueryClientProvider, {
      client,
      get children() {
        return createComponent(() => {
          const events = useQuery(() => homeSessionEventsQuery(cache))
          const index = useQuery(() => homeSessionIndexQuery(cache, list as never))
          const sessions = createMemo(() =>
            retainHomeSessions(cache.sessions(index.data, events.data), SESSION_LIMIT, Date.now()).sort(
              compareSessionTime,
            ),
          )
          read = sessions
          indexError = () => index.error
          return null
        }, {})
      },
    })
    return dispose
  })

  return { cache, client, dispose, rows: () => read(), error: () => indexError() }
}

describe("sidebar live session list", () => {
  test("a session created after the index loaded joins its project group", async () => {
    const existing = info("ses_old", 10)
    const harness = mountSidebar(async () => page([existing]))
    await settle()
    expect(harness.rows().map((session) => session.id)).toEqual(["ses_old"])

    harness.cache.apply({ type: "session.created", properties: { sessionID: "ses_new", info: info("ses_new", 20) } })
    await settle()

    expect(harness.rows().map((session) => session.id)).toEqual(["ses_new", "ses_old"])
    expect(groups(harness.rows(), DIRECTORY).map((group) => group.sessions.length)).toEqual([2])
    harness.dispose()
  })

  test("a refetch whose page predates the new session does not drop its row", async () => {
    const existing = info("ses_old", 10)
    let served = [existing]
    const harness = mountSidebar(async () => page(served))
    await settle()

    harness.cache.apply({ type: "session.created", properties: { sessionID: "ses_new", info: info("ses_new", 20) } })
    await settle()
    expect(harness.rows().map((session) => session.id)).toEqual(["ses_new", "ses_old"])

    await harness.client.refetchQueries({ queryKey: harness.cache.indexKey, exact: true })
    await settle()
    expect(harness.rows().map((session) => session.id)).toEqual(["ses_new", "ses_old"])

    served = [existing, info("ses_new", 20)]
    await harness.client.refetchQueries({ queryKey: harness.cache.indexKey, exact: true })
    await settle()
    expect(harness.rows().map((session) => session.id)).toEqual(["ses_new", "ses_old"])
    harness.dispose()
  })

  test("a session created while the index request is still in flight survives it", async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const harness = mountSidebar(async () => {
      await gate
      return page([info("ses_old", 10)])
    })
    await settle()

    harness.cache.apply({ type: "session.created", properties: { sessionID: "ses_new", info: info("ses_new", 20) } })
    await settle()
    expect(harness.rows().map((session) => session.id)).toEqual(["ses_new"])

    release?.()
    await settle()
    expect(harness.rows().map((session) => session.id)).toEqual(["ses_new", "ses_old"])
    harness.dispose()
  })

  test("a failed index still shows the sessions created since boot", async () => {
    const harness = mountSidebar(async () => {
      throw new Error("v2 session list unavailable")
    })
    await settle()
    expect(harness.error()).toBeInstanceOf(Error)

    harness.cache.apply({ type: "session.created", properties: { sessionID: "ses_new", info: info("ses_new", 20) } })
    await settle()
    expect(harness.rows().map((session) => session.id)).toEqual(["ses_new"])
    harness.dispose()
  })
})
