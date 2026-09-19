import type { ServerConnection } from "./server"
import type { Tab } from "./tabs"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"

export function migrateTabs(value: unknown, fallback: ServerConnection.Key): Tab[] {
  if (!Array.isArray(value)) return []
  return value.flatMap<Tab>((tab) => {
    if (!tab || typeof tab !== "object") return []
    if ("server" in tab && typeof tab.server !== "string") return []
    const server = ("server" in tab ? tab.server : fallback) as ServerConnection.Key
    if (tab.type === "session" && typeof tab.sessionId === "string") {
      return [{ type: tab.type, server, sessionId: tab.sessionId }]
    }
    if (
      tab.type === "draft" &&
      typeof tab.draftID === "string" &&
      typeof tab.directory === "string" &&
      (tab.worktree === undefined || typeof tab.worktree === "string")
    ) {
      // A build before pages/home.tsx had its fallback could persist a draft rooted at "",
      // which restores as a blank screen every launch until the tab is closed — and the tab
      // strip is the thing that blank screen is hiding. Restoring it at the system workspace
      // heals an app that is already in that state.
      return [
        {
          type: tab.type,
          server,
          draftID: tab.draftID,
          directory: tab.directory || SYSTEM_WORKSPACE,
          worktree: tab.worktree,
        },
      ]
    }
    return []
  })
}
