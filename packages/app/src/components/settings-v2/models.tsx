import { useFilteredList } from "@trapgaint-ai/ui/hooks"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { Icon as IconV2 } from "@trapgaint-ai/ui/v2/icon"
import { IconButtonV2 } from "@trapgaint-ai/ui/v2/icon-button-v2"
import { SelectV2 } from "@trapgaint-ai/ui/v2/select-v2"
import { TextInputV2 } from "@trapgaint-ai/ui/v2/text-input-v2"
import { useQueryClient } from "@tanstack/solid-query"
import { type Component, createMemo, createSignal, For, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { useModels } from "@/context/models"
import { useServerSync } from "@/context/server-sync"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import "./settings-v2.css"

type ModelItem = ReturnType<ReturnType<typeof useModels>["list"]>[number]
type ModelOption = { id: string; label: string }

export const SettingsModelsV2: Component = () => {
  const language = useLanguage()
  const models = useModels()
  const serverSync = useServerSync()
  const queryClient = useQueryClient()
  const [showAll, setShowAll] = createSignal(false)

  const list = useFilteredList<ModelItem>({
    items: (_filter) => models.list(),
    key: (x) => `${x.provider.id}:${x.id}`,
    filterKeys: ["provider.name", "name", "id"],
    sortBy: (a, b) => a.name.localeCompare(b.name),
  })

  // Task Models: the Explore subagent's model. "" (Default) leaves it to the
  // cost- and availability-aware default — agent.ts treats a falsy model that
  // way — so selecting Default writes an empty string, which deep-merge can set
  // without needing to delete the key.
  const exploreModel = () => serverSync().data.config.agent?.explore?.model ?? ""
  const exploreOptions = createMemo<ModelOption[]>(() => [
    { id: "", label: language.t("settings.models.default") },
    ...models
      .list()
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((m) => ({ id: `${m.provider.id}/${m.id}`, label: m.name })),
  ])
  const setExplore = (id: string) => void serverSync().updateConfig({ agent: { explore: { model: id } } })

  // Default view mirrors the model picker: only the models that would appear
  // there (visible). "View All Models" reveals the rest; searching always spans
  // the full list.
  const searching = () => list.filter().trim().length > 0
  const shown = createMemo<ModelItem[]>(() => {
    if (searching()) return list.flat()
    const all = models
      .list()
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
    if (showAll()) return all
    return all.filter((m) => models.visible({ providerID: m.provider.id, modelID: m.id }))
  })

  const refresh = () => void queryClient.invalidateQueries()

  return (
    <>
      <div class="settings-v2-tab-header settings-v2-tab-header--stacked">
        <h2 class="settings-v2-tab-title">{language.t("settings.models.title")}</h2>
        <p class="settings-v2-subtitle">{language.t("settings.models.subtitle")}</p>
      </div>

      <div class="settings-v2-tab-body settings-v2-models">
        {/* Task Models */}
        <div class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("settings.models.taskModels")}</h3>
          <div class="settings-v2-task-model">
            <div class="settings-v2-task-model-text">
              <span class="settings-v2-task-model-title">{language.t("settings.models.explore.title")}</span>
              <span class="settings-v2-task-model-description">
                {language.t("settings.models.explore.description")}
              </span>
            </div>
            <div class="settings-v2-task-model-control">
              <SelectV2
                options={exploreOptions()}
                current={exploreOptions().find((o) => o.id === exploreModel())}
                value={(o) => o.id}
                label={(o) => o.label}
                onSelect={(o) => o && setExplore(o.id)}
              />
              <span
                class="settings-v2-task-model-help"
                role="img"
                aria-label={language.t("settings.models.explore.description")}
                title={language.t("settings.models.explore.description")}
              >
                ?
              </span>
            </div>
          </div>
        </div>

        {/* Model picker list */}
        <div class="settings-v2-models-card">
          <div class="settings-v2-models-search">
            <TextInputV2
              type="search"
              appearance="base"
              class="!w-full"
              value={list.filter()}
              onInput={(event) => list.onInput(event.currentTarget.value)}
              placeholder={language.t("settings.models.add.placeholder")}
              spellcheck={false}
              autocorrect="off"
              autocomplete="off"
              autocapitalize="off"
              aria-label={language.t("settings.models.add.placeholder")}
            />
            <IconButtonV2
              type="button"
              variant="ghost-muted"
              size="small"
              aria-label={language.t("settings.models.refresh")}
              icon={<IconV2 name="outline-reset" size="small" />}
              onClick={refresh}
            />
          </div>

          <Show
            when={!list.grouped.loading}
            fallback={<div class="settings-v2-models-status">{language.t("common.loading")}</div>}
          >
            <Show
              when={shown().length > 0}
              fallback={
                <div class="settings-v2-models-status">
                  <span>{language.t("dialog.model.empty")}</span>
                  <Show when={searching()}>
                    <span class="settings-v2-models-status-filter">&quot;{list.filter()}&quot;</span>
                  </Show>
                </div>
              }
            >
              <SettingsListV2>
                <For each={shown()}>
                  {(item) => {
                    const key = { providerID: item.provider.id, modelID: item.id }
                    return (
                      <SettingsRowV2 title={item.name} description="">
                        <Switch
                          checked={models.visible(key)}
                          onChange={(checked) => models.setVisibility(key, checked)}
                          hideLabel
                        >
                          {item.name}
                        </Switch>
                      </SettingsRowV2>
                    )
                  }}
                </For>
              </SettingsListV2>
            </Show>

            <Show when={!searching()}>
              <button type="button" class="settings-v2-models-viewall" onClick={() => setShowAll((value) => !value)}>
                {showAll() ? language.t("settings.models.viewLess") : language.t("settings.models.viewAll")}
              </button>
            </Show>
          </Show>
        </div>
      </div>
    </>
  )
}
