import type { Session } from "@trapgaint-ai/sdk/v2/client"
import { useQuery } from "@tanstack/solid-query"
import { createMemo } from "solid-js"
import {
  homeSessionEventsQuery,
  homeSessionIndexQuery,
  retainHomeSessions,
} from "@/context/global-sync/home-session-index"
import { useLayout } from "@/context/layout"
import { usePlatform } from "@/context/platform"
import { ServerConnection, useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import { androidProjectKey, pathKey } from "@/utils/path-key"
import { compareSessionTime, displayName } from "./helpers"

export function createSidebarHistory(limit?: number) {
  const layout = useLayout()
  const platform = usePlatform()
  const server = useServer()
  const sdk = useServerSDK()
  const sync = useServerSync()
  const tabs = useTabs()
  const android = () => platform.os === "android" && ServerConnection.builtin(sdk().server)
  const projectKey = (directory: string) => (android() ? androidProjectKey(directory) : pathKey(directory))
  const events = useQuery(() => homeSessionEventsQuery(sync().homeSessions))
  const index = useQuery(() =>
    homeSessionIndexQuery(sync().homeSessions, (input, options) => sdk().client.v2.session.list(input, options)),
  )
  const all = createMemo(() => sync().homeSessions.sessions(index.data, events.data))
  const sessions = createMemo(() =>
    limit === undefined
      ? all().toSorted(compareSessionTime)
      : retainHomeSessions(all(), limit, Date.now()).sort(compareSessionTime),
  )
  const archived = createMemo(() => new Set(server.projects.recentlyClosed().map(projectKey)))

  // Match worktrees by directory. Distinct folders inside a repository may share a project ID.
  const groups = createMemo(() => {
    const projects = layout.projects.list()
    const roots = new Map(
      projects.flatMap((project) =>
        [project.worktree, ...(project.sandboxes ?? [])].map((dir) => [projectKey(dir), project.worktree] as const),
      ),
    )
    const result = new Map(
      projects.map((project) => [
        projectKey(project.worktree),
        { directory: project.worktree, name: displayName(project), sessions: [] as Session[] },
      ]),
    )
    for (const session of sessions()) {
      const directory = roots.get(projectKey(session.directory)) ?? session.directory
      const key = projectKey(directory)
      let group = result.get(key)
      if (!group) {
        if (archived().has(key)) continue
        group = { directory, name: displayName({ worktree: directory }), sessions: [] }
        result.set(key, group)
      }
      if (limit === undefined || group.sessions.length < limit) group.sessions.push(session)
    }
    return result
  })
  // Streamed updates replace session objects. Keep project DOM nodes keyed by stable directory strings.
  const keys = createMemo(() => Array.from(groups().keys()))

  return {
    all,
    sessions,
    events,
    index,
    groups,
    keys,
    projectKey,
    open(session: Session) {
      const directory = android()
        ? (layout.projects.list().find((project) => projectKey(project.worktree) === projectKey(session.directory))
            ?.worktree ?? session.directory)
        : session.directory
      layout.projects.open(directory)
      server.projects.touch(directory)
      tabs.select(tabs.addSessionTab({ server: server.key, sessionId: session.id }))
    },
    newDraft(directory: string) {
      layout.projects.open(directory)
      server.projects.touch(directory)
      void tabs.newDraft({ server: server.key, directory })
    },
  }
}
