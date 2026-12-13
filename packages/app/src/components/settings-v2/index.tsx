import { createMemo, Show } from "solid-js"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { Dialog, DialogHeader, DialogTitle } from "@trapgaint-ai/ui/v2/dialog-v2"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { ModelsProvider } from "@/context/models"
import { isAgentWorkbench, usePlatform } from "@/context/platform"
import { ServerConnection, useServer } from "@/context/server"
import { ServerSDKProvider } from "@/context/server-sdk"
import { ServerSyncProvider, useServerSync } from "@/context/server-sync"
import { useGlobal } from "@/context/global"
import { useTabs } from "@/context/tabs"
import { SettingsWindow } from "./dialog-settings-v2"

export function DialogSettings(props: { sessionID?: string; defaultValue?: string }) {
  const workbench = isAgentWorkbench(usePlatform())
  const dialog = useDialog()
  const layout = useLayout()
  const tabs = useTabs()
  const server = useServer()
  const global = useGlobal()
  const sync = useServerSync()
  const language = useLanguage()
  const target = createMemo(() => {
    const route = layout.route()
    if (route.type === "home" || !route.server) return server.current
    return global.servers.list().find((item) => ServerConnection.key(item) === route.server)
  })
  const sessionID = createMemo(() => {
    const route = layout.route()
    return route.type === "session" ? route.sessionId : props.sessionID
  })
  const directory = createMemo(() => {
    const route = layout.route()
    if (route.type === "dir-new-sesssion") return route.dir
    if (route.type === "draft") {
      const draft = tabs.store.find((item) => item.type === "draft" && item.draftID === route.draftID)
      return draft?.type === "draft" ? (draft.worktree ?? draft.directory) : undefined
    }
    const id = sessionID()
    if (!id) return
    if (!workbench) return sync().session.get(id)?.directory
    const connection = target()
    if (connection) return global.ensureServerCtx(connection).sync.session.get(id)?.directory
  })
  const content = () => (
    <SettingsWindow
      sessionID={sessionID()}
      directory={directory()}
      defaultValue={props.defaultValue}
      openPage={(page) => dialog.push(() => <DialogSettings sessionID={sessionID()} defaultValue={page} />)}
    />
  )
  if (!workbench) return content()

  return (
    <Show
      when={target()}
      keyed
      fallback={
        <Dialog fit>
          <DialogHeader>
            <DialogTitle>{language.t("error.serverSDK.noServerAvailable")}</DialogTitle>
          </DialogHeader>
        </Dialog>
      }
    >
      {(connection) => (
        <ServerSDKProvider server={() => connection}>
          <ServerSyncProvider server={() => connection}>
            <ModelsProvider directory={directory}>{content()}</ModelsProvider>
          </ServerSyncProvider>
        </ServerSDKProvider>
      )}
    </Show>
  )
}
