import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePermission } from "@/context/permission"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import { createPermissionScopeController } from "./general-controllers"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"

export function SettingsSecurityV2(props: { sessionID?: string; directory?: string }) {
  const language = useLanguage()
  const permission = usePermission()
  const sdk = useServerSDK()
  const chat = createPermissionScopeController(() => props.sessionID)
  const state = () => permission.ensureServerState(ServerConnection.key(sdk().server))
  const workspace = () => (props.directory === SYSTEM_WORKSPACE ? undefined : props.directory)

  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("workbench.settings.security")}</h2>
      </div>
      <div class="settings-v2-tab-body">
        <section class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("command.category.permissions")}</h3>
          <SettingsListV2>
            <SettingsRowV2
              title={language.t("settings.security.chat")}
              description={language.t(props.sessionID ? "settings.security.chatHint" : "settings.security.openChat")}
            >
              <Switch
                data-action="settings-auto-accept-permissions"
                hideLabel
                checked={chat.accepting()}
                disabled={!chat.enabled()}
                onChange={chat.set}
              >
                {language.t("settings.security.chat")}
              </Switch>
            </SettingsRowV2>
            <SettingsRowV2
              title={language.t("settings.security.workspace")}
              description={
                <span class="wrap-anywhere">
                  <Show when={workspace()} fallback={language.t("settings.security.openWorkspace")}>
                    {(directory) => language.t("settings.security.workspaceHint", { directory: directory() })}
                  </Show>
                </span>
              }
            >
              <Switch
                data-action="settings-auto-accept-workspace"
                hideLabel
                checked={!!workspace() && state().isAutoAcceptingDirectory(workspace()!)}
                disabled={!workspace() || !state().ready()}
                onChange={(checked) => {
                  const directory = workspace()
                  if (!directory || !state().ready() || state().isAutoAcceptingDirectory(directory) === checked) return
                  state().toggleAutoAcceptDirectory(directory)
                }}
              >
                {language.t("settings.security.workspace")}
              </Switch>
            </SettingsRowV2>
          </SettingsListV2>
        </section>
      </div>
    </>
  )
}
