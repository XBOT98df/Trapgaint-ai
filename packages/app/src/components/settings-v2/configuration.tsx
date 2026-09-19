import { For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { SelectV2 } from "@trapgaint-ai/ui/v2/select-v2"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { useLanguage } from "@/context/language"
import { useServerSync } from "@/context/server-sync"
import type { Config, PermissionActionConfig } from "@trapgaint-ai/sdk/v2/client"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"

const tools = ["read", "edit", "bash", "external_directory", "webfetch", "websearch", "task", "skill"] as const
const actions = ["default", "ask", "allow", "deny"] as const

export function ConfigurationDefaultsV2() {
  const language = useLanguage()
  const sync = useServerSync()
  const [store, setStore] = createStore({ pending: false, error: false })
  const permission = () => {
    const rules = sync().data.config.permission
    return typeof rules === "string" ? { "*": rules } : (rules ?? {})
  }
  const update = async (config: Config) => {
    if (store.pending) return
    setStore({ pending: true, error: false })
    await sync()
      .updateConfig(config)
      .then((result) => {
        if (result.error) setStore("error", true)
      })
      .catch(() => setStore("error", true))
      .finally(() => setStore("pending", false))
  }
  const setPermission = (tool: (typeof tools)[number], action: "default" | PermissionActionConfig) => {
    // A wildcard carries the existing global policy when it was configured as a string.
    if (action === "default") return
    const rules = sync().data.config.permission
    void update({ permission: { ...(typeof rules === "string" ? { "*": rules } : {}), [tool]: action } })
  }
  return (
    <>
      <div class="settings-v2-section">
        <h3 class="settings-v2-section-title">{language.t("settings.configuration.permissions")}</h3>
        <p class="settings-v2-note">{language.t("settings.configuration.scope")}</p>
        <SettingsListV2>
          <For each={tools}>
            {(tool) => {
              const current = () => {
                const value = permission()[tool]
                return typeof value === "string" ? value : "default"
              }
              return (
                <SettingsRowV2
                  title={language.t(`settings.configuration.tool.${tool}`)}
                  description={language.t(`settings.configuration.tool.${tool}.description`)}
                >
                  <SelectV2<(typeof actions)[number]>
                    appearance="inline"
                    disabled={store.pending}
                    options={actions.filter((action) => action !== "default" || current() === "default")}
                    current={current()}
                    label={(action) =>
                      language.t(
                        action === "default" && typeof permission()[tool] === "object"
                          ? "settings.configuration.custom"
                          : `settings.configuration.action.${action}`,
                      )
                    }
                    onSelect={(action) => action && setPermission(tool, action)}
                  />
                </SettingsRowV2>
              )
            }}
          </For>
        </SettingsListV2>
      </div>
      <div class="settings-v2-section">
        <h3 class="settings-v2-section-title">{language.t("settings.configuration.context")}</h3>
        <SettingsListV2>
          <SettingsRowV2
            title={language.t("settings.configuration.compaction")}
            description={language.t("settings.configuration.compaction.description")}
          >
            <Switch
              aria-label={language.t("settings.configuration.compaction")}
              disabled={store.pending}
              checked={sync().data.config.compaction?.auto !== false}
              onChange={(value) => void update({ compaction: { auto: value } })}
            />
          </SettingsRowV2>
          <SettingsRowV2
            title={language.t("settings.configuration.prune")}
            description={language.t("settings.configuration.prune.description")}
          >
            <Switch
              aria-label={language.t("settings.configuration.prune")}
              disabled={store.pending}
              checked={sync().data.config.compaction?.prune === true}
              onChange={(value) => void update({ compaction: { prune: value } })}
            />
          </SettingsRowV2>
          <SettingsRowV2
            title={language.t("settings.configuration.snapshots")}
            description={language.t("settings.configuration.snapshots.description")}
          >
            <Switch
              aria-label={language.t("settings.configuration.snapshots")}
              disabled={store.pending}
              checked={sync().data.config.snapshot !== false}
              onChange={(value) => void update({ snapshot: value })}
            />
          </SettingsRowV2>
        </SettingsListV2>
      </div>
      <Show when={store.error}>
        <p class="settings-v2-note" role="alert">
          {language.t("settings.configuration.error")}
        </p>
      </Show>
    </>
  )
}
