import { SelectV2 } from "@trapgaint-ai/ui/v2/select-v2"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { createMemo, For } from "solid-js"
import { formatKeybind } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useModels, type ModelKey } from "@/context/models"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useSettings } from "@/context/settings"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"

type DefaultModelOption = { name: string; provider: string; model?: ModelKey }
const followupOptions: ("steer" | "queue")[] = ["steer", "queue"]

export function SettingsAgentsV2() {
  const language = useLanguage()
  const models = useModels()
  const sdk = useServerSDK()
  const settings = useSettings()
  const server = () => ServerConnection.key(sdk().server)
  const preferred = () => settings.general.defaultModel(server())
  const options = createMemo<DefaultModelOption[]>(() => [
    { name: language.t("workbench.settings.agents.model.automatic"), provider: "" },
    ...models
      .list()
      .map((item) => ({
        name: item.name,
        provider: item.provider.name,
        model: { providerID: item.provider.id, modelID: item.id },
      }))
      .sort((left, right) => left.provider.localeCompare(right.provider) || left.name.localeCompare(right.name)),
  ])
  const model = createMemo(() => {
    const saved = preferred()
    return options().find(
      (item) => item.model?.providerID === saved?.providerID && item.model?.modelID === saved?.modelID,
    )
  })
  const shortcut = () =>
    language.t("workbench.settings.agents.submit.title", { shortcut: formatKeybind("mod+enter", language.t) })
  const feed = [
    {
      key: "reasoningSummaries",
      action: "settings-feed-reasoning-summaries",
      read: settings.general.showReasoningSummaries,
      write: settings.general.setShowReasoningSummaries,
    },
    {
      key: "shellToolPartsExpanded",
      action: "settings-feed-shell-tool-parts-expanded",
      read: settings.general.shellToolPartsExpanded,
      write: settings.general.setShellToolPartsExpanded,
    },
    {
      key: "editToolPartsExpanded",
      action: "settings-feed-edit-tool-parts-expanded",
      read: settings.general.editToolPartsExpanded,
      write: settings.general.setEditToolPartsExpanded,
    },
  ] as const

  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("settings.agents.title")}</h2>
      </div>
      <div class="settings-v2-tab-body">
        <div class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("workbench.chat")}</h3>
          <SettingsListV2>
            <SettingsRowV2
              title={language.t("workbench.settings.agents.model.title")}
              description={language.t("workbench.settings.agents.model.description")}
            >
              <SelectV2
                appearance="inline"
                data-action="settings-default-model"
                modal
                aria-label={language.t("workbench.settings.agents.model.title")}
                options={options()}
                current={model()}
                placeholder={preferred()?.modelID}
                value={(item) => (item.model ? `${item.model.providerID}/${item.model.modelID}` : "automatic")}
                label={(item) => item.name}
                groupBy={(item) => item.provider}
                onSelect={(item) => item && settings.general.setDefaultModel(server(), item.model)}
              />
            </SettingsRowV2>
            <SettingsRowV2
              title={language.t("settings.general.row.followup.title")}
              description={language.t("settings.general.row.followup.description")}
            >
              <SelectV2
                appearance="inline"
                data-action="settings-followup"
                modal
                aria-label={language.t("settings.general.row.followup.title")}
                options={followupOptions}
                current={settings.general.followup()}
                label={(value) => language.t(`settings.general.row.followup.option.${value}`)}
                onSelect={(value) => value && settings.general.setFollowup(value)}
              />
            </SettingsRowV2>
            <SettingsRowV2 title={shortcut()} description={language.t("workbench.settings.agents.submit.description")}>
              <Switch
                data-action="settings-submit-mod-enter"
                hideLabel
                checked={settings.general.submitWithModEnter()}
                onChange={settings.general.setSubmitWithModEnter}
              >
                {shortcut()}
              </Switch>
            </SettingsRowV2>
            <SettingsRowV2
              title={language.t("workbench.settings.agents.picker.title")}
              description={language.t("workbench.settings.agents.picker.description")}
            >
              <Switch
                data-action="settings-show-custom-agents"
                hideLabel
                checked={settings.general.showAgentPicker()}
                onChange={settings.general.setShowAgentPicker}
              >
                {language.t("workbench.settings.agents.picker.title")}
              </Switch>
            </SettingsRowV2>
          </SettingsListV2>
        </div>
        <div class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("settings.general.section.feed")}</h3>
          <SettingsListV2>
            <For each={feed}>
              {(item) => (
                <SettingsRowV2
                  title={language.t(`settings.general.row.${item.key}.title`)}
                  description={language.t(`settings.general.row.${item.key}.description`)}
                >
                  <Switch data-action={item.action} hideLabel checked={item.read()} onChange={item.write}>
                    {language.t(`settings.general.row.${item.key}.title`)}
                  </Switch>
                </SettingsRowV2>
              )}
            </For>
          </SettingsListV2>
        </div>
      </div>
    </>
  )
}
