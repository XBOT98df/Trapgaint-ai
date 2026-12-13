import type { Session } from "@trapgaint-ai/sdk/v2/client"
import { compareSessionTime, displayName } from "@/pages/layout/helpers"
import { pathKey } from "@/utils/path-key"
import { sessionTitle, withTimestampedFallback } from "@/utils/session-title"

export const sidebarGroupings = ["repository", "workspace", "updated", "status", "environment"] as const
export const sidebarStatuses = ["attention", "error", "unread", "working", "done"] as const
export type SidebarGrouping = (typeof sidebarGroupings)[number]
export type SidebarStatus = (typeof sidebarStatuses)[number]
export type SidebarFilters = {
  grouping: SidebarGrouping
  chatOrder: "updated" | "status"
  groupOrder: "updated" | "manual"
  timestamps: boolean
  workspace: boolean
  machine: boolean
  status: SidebarStatus[]
  environment: "all" | "local" | "remote"
}

export const sidebarDefaults: SidebarFilters = {
  grouping: "repository",
  chatOrder: "updated",
  groupOrder: "manual",
  timestamps: true,
  workspace: false,
  machine: false,
  status: [],
  environment: "all",
}

type Group = { name: string; directory?: string; sessions: Session[] }
type Bucket = "today" | "yesterday" | "week" | "older"

export function filterSidebarHistory(input: {
  repositories: ReadonlyMap<string, Group>
  projectKey?: (directory: string) => string
  filters: SidebarFilters
  search: string
  now: number
  local: boolean
  environment: string
  status: (session: Session) => Exclude<SidebarStatus, "unread">
  unread: (session: Session) => boolean
  label: (id: SidebarStatus | Bucket) => string
}) {
  const result = new Map<string, Group>()
  const filters = input.filters
  const search = input.search.trim().toLocaleLowerCase()
  const day = new Date(input.now)
  const start = (days: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate() - days).getTime()
  const today = start(0)
  const yesterday = start(1)
  const week = start(7)
  const grouping = filters.grouping
  const environmentMatches = filters.environment === "all" || (filters.environment === "local") === input.local
  if (!environmentMatches) return result

  const groupFor = (repo: string, group: Group, session: Session) => {
    if (grouping === "repository") return { key: repo, name: group.name, directory: group.directory }
    if (grouping === "workspace")
      return {
        key: (input.projectKey ?? pathKey)(session.directory),
        name: displayName({ worktree: session.directory }),
        directory: session.directory,
      }
    if (grouping === "environment") return { key: "environment", name: input.environment }
    if (grouping === "status") {
      const key = input.status(session)
      return { key, name: input.label(key) }
    }
    const updated = session.time.updated ?? session.time.created
    const key: Bucket =
      updated >= today ? "today" : updated >= yesterday ? "yesterday" : updated >= week ? "week" : "older"
    return { key, name: input.label(key) }
  }
  for (const [repo, group] of input.repositories) {
    const repoMatches =
      !search ||
      group.name.toLocaleLowerCase().includes(search) ||
      group.directory?.toLocaleLowerCase().includes(search)
    if (
      (grouping === "repository" || grouping === "workspace") &&
      !filters.status.length &&
      repoMatches &&
      !result.has(repo)
    ) {
      result.set(repo, { name: group.name, directory: group.directory, sessions: [] })
    }
    for (const session of group.sessions) {
      if (
        !repoMatches &&
        !sessionTitle(withTimestampedFallback(session))?.toLocaleLowerCase().includes(search) &&
        !session.directory.toLocaleLowerCase().includes(search)
      )
        continue
      if (
        filters.status.length &&
        !filters.status.some((key) => (key === "unread" ? input.unread(session) : input.status(session) === key))
      )
        continue
      const target = groupFor(repo, group, session)
      const existing = result.get(target.key)
      if (existing) {
        existing.sessions.push(session)
        continue
      }
      result.set(target.key, { ...target, sessions: [session] })
    }
  }
  for (const group of result.values()) {
    group.sessions.sort((a, b) => {
      if (filters.chatOrder === "status") {
        const status = sidebarStatuses.indexOf(input.status(a)) - sidebarStatuses.indexOf(input.status(b))
        if (status) return status
      }
      return compareSessionTime(a, b)
    })
  }
  if (grouping === "updated") {
    const order = ["today", "yesterday", "week", "older"]
    return new Map([...result].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)))
  }
  if (grouping === "status") {
    const order: readonly string[] = sidebarStatuses
    return new Map([...result].sort(([a], [b]) => order.indexOf(a) - order.indexOf(b)))
  }
  if (filters.groupOrder === "updated") {
    const newest = (group: Group) =>
      group.sessions.reduce((max, item) => Math.max(max, item.time.updated ?? item.time.created), 0)
    return new Map([...result].sort((a, b) => newest(b[1]) - newest(a[1])))
  }
  return result
}
