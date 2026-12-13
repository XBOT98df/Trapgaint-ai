import { useSearchParams } from "@solidjs/router"
import { useMutation } from "@tanstack/solid-query"
import { createMemo, For, Show } from "solid-js"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import { showToast } from "@/utils/toast"
import { ExternalLink } from "../external-link"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"

const statuses = {
  pending: "common.loading",
  connected: "mcp.status.connected",
  disabled: "mcp.status.disabled",
  failed: "mcp.status.failed",
  needs_auth: "mcp.status.needs_auth",
  needs_client_registration: "workbench.settings.mcpRegistration",
} as const

export function SettingsAppsV2(props: { directory?: string }) {
  const language = useLanguage()
  const server = useServerSync()
  const dialog = useDialog()
  const [, setSearch] = useSearchParams()
  const workspace = createMemo(() => (props.directory ? server().ensureDirSyncContext(props.directory) : undefined))
  const servers = createMemo(() => Object.entries(workspace()?.data.mcp ?? {}).sort(([a], [b]) => a.localeCompare(b)))
  const plugins = createMemo(() =>
    (workspace()?.data.config.plugin ?? server().data.config.plugin ?? []).map((item) =>
      typeof item === "string" ? item : item[0],
    ),
  )
  const toggle = useMutation(() => ({
    mutationFn: (name: string) => workspace()!.mcp.toggle(name),
    onError: (error) =>
      showToast({ variant: "error", title: language.t("common.requestFailed"), description: error.message }),
  }))

  return (
    <>
      <div class="settings-v2-tab-header wb-settings-header-actions">
        <h2 class="settings-v2-tab-title">{language.t("workbench.settings.apps")}</h2>
        <ButtonV2
          size="normal"
          variant="neutral"
          onClick={() => {
            dialog.close()
            setSearch({ agentView: "customize" })
          }}
        >
          {language.t("workbench.sidebar.customize")}
        </ButtonV2>
      </div>
      <div class="settings-v2-tab-body">
        <section class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("workbench.customize.mcps")}</h3>
          <SettingsListV2>
            <Show
              when={servers().length}
              fallback={
                <div class="wb-settings-empty">
                  <span>
                    {language.t(
                      !workspace()
                        ? "workbench.settings.workspaceRequired"
                        : !workspace()?.data.mcp_ready
                          ? "common.loading"
                          : "dialog.mcp.empty",
                    )}
                  </span>
                  <ExternalLink class="settings-v2-link" href="https://trapgaint.studio/docs/mcp-servers/">
                    {language.t("workbench.customize.docs")}
                  </ExternalLink>
                </div>
              }
            >
              <For each={servers()}>
                {([name, connection]) => (
                  <SettingsRowV2
                    title={name}
                    description={
                      connection.status === "failed" || connection.status === "needs_client_registration"
                        ? connection.error || language.t(statuses[connection.status])
                        : language.t(statuses[connection.status])
                    }
                  >
                    <Switch
                      checked={connection.status === "connected"}
                      disabled={toggle.isPending || connection.status === "pending"}
                      onChange={() => toggle.mutate(name)}
                      hideLabel
                    >
                      {name}
                    </Switch>
                  </SettingsRowV2>
                )}
              </For>
            </Show>
          </SettingsListV2>
        </section>
        <section class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("status.popover.tab.plugins")}</h3>
          <SettingsListV2>
            <For
              each={plugins()}
              fallback={<p class="wb-settings-empty">{language.t("workbench.settings.pluginsEmpty")}</p>}
            >
              {(plugin) => <div class="wb-settings-plugin">{plugin}</div>}
            </For>
          </SettingsListV2>
        </section>
      </div>
    </>
  )
}
