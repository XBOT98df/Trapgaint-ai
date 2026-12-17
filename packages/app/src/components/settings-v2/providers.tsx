import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { TextInputV2 } from "@trapgaint-ai/ui/v2/text-input-v2"
import { Icon } from "@trapgaint-ai/ui/icon"
import { createStore } from "solid-js/store"
import type { CustomProviderFormat } from "../dialog-custom-provider-form"
import { Tag } from "@trapgaint-ai/ui/v2/badge-v2"
import { ProviderIcon, inferProviderIcon } from "@trapgaint-ai/ui/provider-icon"
import { useProviderSettings } from "@/components/provider-settings"
import { popularProviders, useProviders } from "@/hooks/use-providers"
import { pulseID } from "@/hooks/provider-catalog"
import { createMemo, type Accessor, type Component, For, Show, Switch, Match } from "solid-js"
import { useLanguage } from "@/context/language"
import { ProviderConnection, CUSTOM_ID, CUSTOM_ANTHROPIC_ID } from "../dialog-connect-provider"
import { CustomProviderForm } from "../dialog-custom-provider"
import { SettingsListV2 } from "./parts/list"
import "./settings-v2.css"

const PROVIDER_NOTES = [
  { match: (id: string) => id === pulseID, key: "pulse.disconnected" },
  { match: (id: string) => id === "anthropic", key: "dialog.provider.anthropic.note" },
  { match: (id: string) => id.startsWith("github-copilot"), key: "dialog.provider.copilot.note" },
  { match: (id: string) => id === "openai", key: "dialog.provider.openai.note" },
  { match: (id: string) => id === "google", key: "dialog.provider.google.note" },
  { match: (id: string) => id === "openrouter", key: "dialog.provider.openrouter.note" },
  { match: (id: string) => id === "vercel", key: "dialog.provider.vercel.note" },
] as const

const PROVIDER_ICON_SIZE = 16

export const SettingsProvidersV2: Component<{
  directory: Accessor<string | undefined>
}> = (props) => {
  const language = useLanguage()
  const access = useProviderSettings()
  const providers = useProviders(props.directory)

  const [state, setState] = createStore<{
    filter: string
    expanded: boolean
    custom?: { id?: string; format: CustomProviderFormat }
    provider?: string
  }>({ filter: "", expanded: false })
  let header: HTMLDivElement | undefined
  let back: (() => void) | undefined
  const edit = (custom: NonNullable<typeof state.custom>) => {
    setState("custom", custom)
    header?.parentElement?.scrollTo(0, 0)
  }
  const close = () => {
    back = undefined
    setState({ custom: undefined, provider: undefined })
  }

  const query = createMemo(() => state.filter.trim().toLowerCase())
  const matches = (item: { name: string; id: string }) =>
    item.name.toLowerCase().includes(query()) || item.id.toLowerCase().includes(query())
  const connected = createMemo(() => providers.connected().filter(matches))
  const disabled = createMemo(() => access.disabled().filter(matches))
  const popular = createMemo(() => {
    const ids = new Set(connected().map((p) => p.id))
    return providers
      .popular()
      .filter((p) => !ids.has(p.id) && matches(p))
      .sort((a, b) => popularProviders.indexOf(a.id) - popularProviders.indexOf(b.id))
  })
  const other = createMemo(() => {
    const ids = new Set([...connected(), ...popular()].map((p) => p.id))
    return Array.from(providers.all().values())
      .filter((p) => !ids.has(p.id) && p.id !== CUSTOM_ID && p.id !== CUSTOM_ANTHROPIC_ID && matches(p))
      .sort((a, b) => a.name.localeCompare(b.name))
  })
  const custom = createMemo(() => {
    if (access.protocol() !== "v1") return []
    return (["openai", "anthropic"] as const).filter((format) =>
      matches({ name: language.t(`provider.custom.${format}.title`), id: format }),
    )
  })
  const note = (id: string) => PROVIDER_NOTES.find((item) => item.match(id))?.key

  function ProviderRow(props: { item: { name: string; id: string }; format?: CustomProviderFormat }) {
    return (
      <div
        class="settings-v2-provider-row"
        data-component={
          props.format === "openai"
            ? "custom-provider-section"
            : props.format
              ? "custom-anthropic-provider-section"
              : undefined
        }
      >
        <div class="settings-v2-provider-lead">
          <ProviderIcon
            id={props.format ? "synthetic" : props.item.id}
            width={PROVIDER_ICON_SIZE}
            height={PROVIDER_ICON_SIZE}
            class="settings-v2-provider-icon shrink-0"
          />
          <div class="settings-v2-provider-copy">
            <div class="settings-v2-provider-main">
              <span class="settings-v2-provider-name">{props.item.name}</span>
              <Show when={props.format}>
                <Tag>{language.t("settings.providers.tag.custom")}</Tag>
              </Show>
            </div>
            <Show
              when={props.format ? language.t(`provider.custom.${props.format}.description`) : undefined}
              fallback={
                <Show when={note(props.item.id)}>
                  {(key) => <p class="settings-v2-provider-description">{language.t(key())}</p>}
                </Show>
              }
            >
              {(description) => <p class="settings-v2-provider-description">{description()}</p>}
            </Show>
          </div>
        </div>
        <ButtonV2
          size="normal"
          variant="neutral"
          icon="plus"
          onClick={() => {
            if (props.format) return edit({ format: props.format })
            setState("provider", props.item.id)
            header?.parentElement?.scrollTo(0, 0)
          }}
        >
          {language.t("common.connect")}
        </ButtonV2>
      </div>
    )
  }

  return (
    <>
      <div ref={header} class="settings-v2-tab-header settings-v2-tab-header--stacked">
        <Show
          when={state.custom || state.provider}
          fallback={
            <>
              <h2 class="settings-v2-tab-title">{language.t("settings.providers.title")}</h2>
              <div class="settings-v2-tab-search">
                <TextInputV2
                  type="search"
                  value={state.filter}
                  leadingIcon={<Icon name="magnifying-glass" size="small" />}
                  placeholder={language.t("dialog.provider.search.placeholder")}
                  aria-label={language.t("dialog.provider.search.placeholder")}
                  spellcheck={false}
                  autocomplete="off"
                  showClearButton={!!state.filter}
                  onClearClick={() => setState("filter", "")}
                  onInput={(event) => {
                    setState("filter", event.currentTarget.value)
                    header?.parentElement?.scrollTo(0, 0)
                  }}
                />
              </div>
            </>
          }
        >
          <div class="flex items-center gap-2">
            <ButtonV2
              size="normal"
              variant="ghost-muted"
              icon="arrow-left"
              aria-label={language.t("common.goBack")}
              onClick={() => (back ?? close)()}
            />
            <h2 class="settings-v2-tab-title">
              <Show
                when={state.provider}
                fallback={state.custom?.id ? language.t("common.edit") : language.t("provider.custom.title")}
              >
                {(id) => {
                  const p = providers.all().get(id()) ?? access.sync().data.provider.all.get(id())
                  return language.t("provider.connect.title", { provider: p?.name ?? id() })
                }}
              </Show>
            </h2>
          </div>
        </Show>
      </div>
      <div class="settings-v2-tab-body settings-v2-providers">
        <Switch>
          <Match when={state.custom}>
            {(current) => (
              <CustomProviderForm hideHeader providerID={current().id} format={current().format} onSuccess={close} />
            )}
          </Match>
          <Match when={state.provider}>
            {(providerID) => (
              <ProviderConnection
                provider={providerID()}
                directory={props.directory}
                hideHeader
                onBack={close}
                setBack={(handler) => (back = handler)}
                onComplete={close}
              />
            )}
          </Match>
          <Match when={true}>
            <Show when={!query() || connected().length}>
              <div class="settings-v2-section" data-component="connected-providers-section">
                <h3 class="settings-v2-section-title">{language.t("settings.providers.section.connected")}</h3>
                <SettingsListV2>
                  <Show
                    when={connected().length > 0}
                    fallback={
                      <div class="settings-v2-provider-empty">{language.t("settings.providers.connected.empty")}</div>
                    }
                  >
                    <For each={connected()}>
                      {(item) => (
                        <div class="settings-v2-provider-row group">
                          <div class="settings-v2-provider-lead">
                            <ProviderIcon
                              id={inferProviderIcon(item.id, {
                                providerName: item.name,
                                modelIDs: Object.keys(item.models),
                                modelNames: Object.values(item.models).map((m) => m.name),
                              })}
                              width={PROVIDER_ICON_SIZE}
                              height={PROVIDER_ICON_SIZE}
                              class="settings-v2-provider-icon shrink-0"
                            />
                            <div class="settings-v2-provider-main">
                              <span class="settings-v2-provider-name truncate">{item.name}</span>
                              <Tag>{access.type(item)}</Tag>
                            </div>
                          </div>
                          <Show
                            when={access.canDisconnect(item)}
                            fallback={
                              <span class="settings-v2-provider-env-hint">
                                {language.t("settings.providers.connected.environmentDescription")}
                              </span>
                            }
                          >
                            <div class="flex items-center gap-2">
                              <Show when={item.id in (access.sync().data.config.provider ?? {})}>
                                <ButtonV2
                                  size="normal"
                                  variant="ghost-muted"
                                  icon="edit"
                                  onClick={() => {
                                    const isAnthropic =
                                      access.sync().data.config.provider?.[item.id]?.npm === "@ai-sdk/anthropic"
                                    edit({ id: item.id, format: isAnthropic ? "anthropic" : "openai" })
                                  }}
                                >
                                  {language.t("common.edit")}
                                </ButtonV2>
                              </Show>
                              <ButtonV2
                                size="normal"
                                variant="ghost-muted"
                                icon="disconnect"
                                disabled={access.busy()}
                                onClick={() => access.change(item)}
                              >
                                {language.t("common.disconnect")}
                              </ButtonV2>
                            </div>
                          </Show>
                        </div>
                      )}
                    </For>
                  </Show>
                </SettingsListV2>
              </div>
            </Show>
            <Show when={disabled().length > 0}>
              <details data-component="disabled-providers-section" open={!!query()}>
                <summary class="settings-v2-section-title cursor-pointer">
                  {language.t("settings.providers.section.disabled")} ({disabled().length})
                </summary>
                <SettingsListV2>
                  <For each={disabled()}>
                    {(item) => (
                      <div class="settings-v2-provider-row">
                        <div class="settings-v2-provider-lead">
                          <ProviderIcon
                            id={item.id}
                            width={PROVIDER_ICON_SIZE}
                            height={PROVIDER_ICON_SIZE}
                            class="shrink-0"
                          />
                          <span class="settings-v2-provider-name truncate" title={item.id}>
                            {item.name}
                          </span>
                        </div>
                        <ButtonV2 variant="outline" disabled={access.busy()} onClick={() => access.change(item)}>
                          {language.t("settings.providers.enable")}
                        </ButtonV2>
                      </div>
                    )}
                  </For>
                </SettingsListV2>
              </details>
            </Show>

            <Show when={popular().length || custom().length}>
              <div class="settings-v2-section">
                <h3 class="settings-v2-section-title">{language.t("settings.providers.section.popular")}</h3>
                <SettingsListV2>
                  <For each={popular()}>{(item) => <ProviderRow item={item} />}</For>
                  <For each={custom()}>
                    {(format) => (
                      <ProviderRow
                        item={{ id: format, name: language.t(`provider.custom.${format}.title`) }}
                        format={format}
                      />
                    )}
                  </For>
                </SettingsListV2>
              </div>
            </Show>
            <Show when={other().length}>
              <Show
                when={state.expanded || query()}
                fallback={
                  <button
                    type="button"
                    class="settings-v2-providers-view-all"
                    onClick={() => setState("expanded", true)}
                  >
                    {language.t("dialog.provider.viewAll")}
                  </button>
                }
              >
                <div class="settings-v2-section">
                  <div class="flex items-center justify-between">
                    <h3 class="settings-v2-section-title">{language.t("dialog.provider.group.other")}</h3>
                    <Show when={!query()}>
                      <button
                        type="button"
                        class="settings-v2-providers-view-all"
                        onClick={() => setState("expanded", false)}
                      >
                        {language.t("ui.common.showLess")}
                      </button>
                    </Show>
                  </div>
                  <SettingsListV2>
                    <For each={other()}>{(item) => <ProviderRow item={item} />}</For>
                  </SettingsListV2>
                </div>
              </Show>
            </Show>
            <Show
              when={
                query() &&
                !connected().length &&
                !disabled().length &&
                !popular().length &&
                !custom().length &&
                !other().length
              }
            >
              <p class="settings-v2-provider-empty" role="status">
                {language.t("dialog.provider.empty")}
              </p>
            </Show>
          </Match>
        </Switch>
      </div>
    </>
  )
}
