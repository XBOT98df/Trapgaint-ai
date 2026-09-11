import { useGlobal } from "@/context/global"
import { ServerConnection, useServer } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { pathKey } from "@/utils/path-key"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import { createEffect } from "solid-js"

export function NewHome() {
  const tabs = useTabs()
  const server = useServer()
  const global = useGlobal()

  createEffect(() => {
    if (!tabs.ready() || !server.ready()) return
    const current = global.servers.list().find((item) => ServerConnection.key(item) === server.key)
    const projects = current ? global.ensureServerCtx(current).projects : undefined
    // Home is a redirect into a fresh draft, so it has to open the project the user last
    // picked in the composer's project selector. projects.list() is in open order and is
    // never resorted, so its first entry is unrelated to what the user chose.
    const open = projects?.list() ?? []
    const last = projects?.last()
    const project = open.find((item) => pathKey(item.worktree) === pathKey(last ?? "")) ?? open[0]
    // A fresh install has no project at all, and this route is the app's entry point, so the
    // draft it made was rooted at "" — which renders nothing, i.e. the black screen on first
    // launch. Pressing "+" appeared to fix it only because the sidebar already falls back to
    // the system workspace; home now falls back to the same place, so the first screen after
    // an install is the one that button opens.
    tabs.newDraft({ server: server.key, directory: project?.worktree ?? SYSTEM_WORKSPACE }, "")
  })

  return null
}
