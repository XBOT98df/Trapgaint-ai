import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Tag } from "@trapgaint-ai/ui/v2/badge-v2"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { ProviderIcon, inferProviderIcon } from "@trapgaint-ai/ui/provider-icon"
import { showToast } from "@/utils/toast"
import { popularProviders, useProviders } from "@/hooks/use-providers"
import { createMemo, createSignal, type Accessor, type Component, For, Show, Switch, Match } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServerProtocol, useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { ProviderConnection, CUSTOM_ID, CUSTOM_ANTHROPIC_ID } from "../dialog-connect-provider"
import { CustomProviderForm } from "../dialog-custom-provider"
import { SettingsListV2 } from "./parts/list"
import "./settings-v2.css"

type ProviderSource = "env" | "api" | "config" | "custom"
type ProviderItem = ReturnType<ReturnType<typeof useProviders>["connected"]>[number]

const PROVIDER_NOTES = [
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
  onBack?: () => void
}> = (props) => {
  const dialog = useDialog()
  const language = useLanguage()
  const serverSdk = useServerSDK()
  const protocol = useServerProtocol()
  const serverSync = useServerSync()
  const providers = useProviders(props.directory)

  const [editingCustom, setEditingCustom] = createSignal<
    { id?: string; format: "openai" | "anthropic" } | string | boolean
  >(false)
  const [connectingProvider, setConnectingProvider] = createSignal<string | undefined>(undefined)
  const [showMore, setShowMore] = createSignal(false)
  const backHandler = { current: undefined as (() => void) | undefined }

  const connect = (provider?: string) => {
    if (provider) {
      backHandler.current = undefined
      setConnectingProvider(provider)
      return
    }
    setShowMore(true)
  }

  const connected = createMemo(() => {
    return providers
      .connected()
  })

  const popular = createMemo(() => {
    const connectedIDs = new Set(connected().map((p) => p.id))
    const items = providers
      .popular()
      .filter((p) => !connectedIDs.has(p.id))
      .slice()
    items.sort((a, b) => popularProviders.indexOf(a.id) - popularProviders.indexOf(b.id))
    return items
  })

  const other = createMemo(() => {
    const connectedIDs = new Set(connected().map((p) => p.id))
    const popularIDs = new Set(popular().map((p) => p.id))
    const items = Array.from(providers.all().values())
      .filter(
        (p) => !connectedIDs.has(p.id) && !popularIDs.has(p.id) && p.id !== CUSTOM_ID && p.id !== CUSTOM_ANTHROPIC_ID,
      )
    items.sort((a, b) => a.name.localeCompare(b.name))
    return items
  })

  const source = (item: ProviderItem): ProviderSource | undefined => {
    if (!("source" in item)) return
    const value = item.source
    if (value === "env" || value === "api" || value === "config" || value === "custom") return value
    return
  }

  const type = (item: ProviderItem) => {
    const current = source(item)
    if (current === "env") return language.t("settings.providers.tag.environment")
    if (current === "api") return language.t("provider.connect.method.apiKey")
    if (current === "config") {
      if (isConfigCustom(item.id)) return language.t("settings.providers.tag.custom")
      return language.t("settings.providers.tag.config")
    }
    if (current === "custom") return language.t("settings.providers.tag.custom")
    return language.t("settings.providers.tag.other")
  }

  const canDisconnect = (item: ProviderItem) =>
    source(item) !== "env" && (protocol() === "v1" || !isConfigCustom(item.id))

  const note = (id: string) => PROVIDER_NOTES.find((item) => item.match(id))?.key

  const isConfigCustom = (providerID: string) => {
    const provider = serverSync().data.config.provider?.[providerID]
    if (!provider) return false
    if (provider.npm !== "@ai-sdk/openai-compatible" && provider.npm !== "@ai-sdk/anthropic") return false
    if (!provider.models || Object.keys(provider.models).length === 0) return false
    return true
  }

  const disableProvider = async (providerID: string, name: string) => {
    if (protocol() !== "v1") return
    const before = serverSync().data.config.disabled_providers ?? []
    const next = before.includes(providerID) ? before : [...before, providerID]
    serverSync().set("config", "disabled_providers", next)

    await serverSync()
      .updateConfig({ disabled_providers: next })
      .then(() => {
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("provider.disconnect.toast.disconnected.title", { provider: name }),
          description: language.t("provider.disconnect.toast.disconnected.description", { provider: name }),
        })
      })
      .catch((err: unknown) => {
        serverSync().set("config", "disabled_providers", before)
        const message = err instanceof Error ? err.message : String(err)
        showToast({ title: language.t("common.requestFailed"), description: message })
      })
  }

  const disconnect = async (providerID: string, name: string) => {
    if (isConfigCustom(providerID)) {
      await serverSdk()
        .client.auth.remove({ providerID })
        .catch(() => undefined)
      await disableProvider(providerID, name)
      return
    }
    await serverSdk()
      .client.auth.remove({ providerID })
      .then(async () => {
        await serverSdk().client.global.dispose()
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("provider.disconnect.toast.disconnected.title", { provider: name }),
          description: language.t("provider.disconnect.toast.disconnected.description", { provider: name }),
        })
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err)
        showToast({ title: language.t("common.requestFailed"), description: message })
      })
  }

  return (
    <>
      <div class="settings-v2-tab-header">
        <Show
          when={editingCustom() || connectingProvider()}
          fallback={<h2 class="settings-v2-tab-title">{language.t("settings.providers.title")}</h2>}
        >
          <div class="flex items-center gap-2">
            <ButtonV2
              size="normal"
              variant="ghost-muted"
              icon="arrow-left"
              onClick={() => {
                if (backHandler.current) {
                  backHandler.current()
                } else {
                  setEditingCustom(false)
                  setConnectingProvider(undefined)
                }
              }}
            />
            <h2 class="settings-v2-tab-title">
              <Switch>
                <Match
                  when={
                    editingCustom() === true ||
                    (typeof editingCustom() === "object" && !(editingCustom() as { id?: string })?.id)
                  }
                >
                  {typeof editingCustom() === "object" &&
                  (editingCustom() as { format?: "openai" | "anthropic" })?.format === "anthropic"
                    ? language.t("provider.custom.anthropic.title")
                    : language.t("provider.custom.openai.title")}
                </Match>
                <Match
                  when={
                    typeof editingCustom() === "string" ||
                    (typeof editingCustom() === "object" && (editingCustom() as { id?: string })?.id)
                  }
                >
                  {language.t("common.edit")}
                </Match>
                <Match when={connectingProvider()}>
                  {(id) => {
                    const p = providers.all().get(id()) ?? serverSync().data.provider.all.get(id())
                    return language.t("provider.connect.title", { provider: p?.name ?? id() })
                  }}
                </Match>
              </Switch>
            </h2>
          </div>
        </Show>
      </div>

      <div class="settings-v2-tab-body settings-v2-providers">
        <Switch>
          <Match when={editingCustom()}>
            {(current) => {
              const val = current()
              const providerID = typeof val === "string" ? val : typeof val === "object" ? val.id : undefined
              const format = typeof val === "object" ? val.format : undefined
              return (
                <CustomProviderForm
                  providerID={providerID}
                  format={format}
                  onSuccess={() => setEditingCustom(false)}
                />
              )
            }}
          </Match>
          <Match when={connectingProvider()}>
            {(providerID) => (
              <ProviderConnection
                provider={providerID()}
                directory={props.directory}
                hideHeader
                onBack={() => setConnectingProvider(undefined)}
                setBack={(handler) => (backHandler.current = handler)}
                onComplete={() => setConnectingProvider(undefined)}
              />
            )}
          </Match>
          <Match when={true}>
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
                            id={inferProviderIcon(item.id, { providerName: item.name, modelIDs: Object.keys(item.models), modelNames: Object.values(item.models).map(m => m.name) })}
                            width={PROVIDER_ICON_SIZE}
                            height={PROVIDER_ICON_SIZE}
                            class="settings-v2-provider-icon shrink-0"
                          />
                          <div class="settings-v2-provider-main">
                            <span class="settings-v2-provider-name truncate">{item.name}</span>
                            <Tag>{type(item)}</Tag>
                          </div>
                        </div>
                        <Show
                          when={canDisconnect(item)}
                          fallback={
                            <span class="settings-v2-provider-env-hint">
                              {language.t("settings.providers.connected.environmentDescription")}
                            </span>
                          }
                        >
                          <div class="flex items-center gap-2">
                            <Show when={item.id in (serverSync().data.config.provider ?? {})}>
                                <ButtonV2
                                  size="normal"
                                  variant="ghost-muted"
                                  icon="edit"
                                  onClick={() => {
                                    const isAnthropic =
                                      serverSync().data.config.provider?.[item.id]?.npm === "@ai-sdk/anthropic"
                                    setEditingCustom({ id: item.id, format: isAnthropic ? "anthropic" : "openai" })
                                  }}
                                >
                                  {language.t("common.edit")}
                                </ButtonV2>
                            </Show>
                            <ButtonV2
                              size="normal"
                              variant="ghost-muted"
                              icon="disconnect"
                              onClick={() => void disconnect(item.id, item.name)}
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

            <div class="settings-v2-section">
              <h3 class="settings-v2-section-title">{language.t("settings.providers.section.popular")}</h3>
              <SettingsListV2>
                <For each={popular()}>
                  {(item) => (
                    <div class="settings-v2-provider-row">
                      <div class="settings-v2-provider-lead">
                        <ProviderIcon
                          id={item.id}
                          width={PROVIDER_ICON_SIZE}
                          height={PROVIDER_ICON_SIZE}
                          class="settings-v2-provider-icon shrink-0"
                        />
                        <div class="settings-v2-provider-copy">
                          <div class="settings-v2-provider-main">
                            <span class="settings-v2-provider-name">{item.name}</span>
                          </div>
                          <Show when={note(item.id)}>
                            {(key) => <p class="settings-v2-provider-description">{language.t(key())}</p>}
                          </Show>
                        </div>
                      </div>
                      <ButtonV2 size="normal" variant="neutral" icon="plus" onClick={() => connect(item.id)}>
                        {language.t("common.connect")}
                      </ButtonV2>
                    </div>
                  )}
                </For>

                <Show when={protocol() === "v1"}>
                  <div class="settings-v2-provider-row" data-component="custom-provider-section">
                    <div class="settings-v2-provider-lead">
                      <ProviderIcon
                        id="synthetic"
                        width={PROVIDER_ICON_SIZE}
                        height={PROVIDER_ICON_SIZE}
                        class="settings-v2-provider-icon shrink-0"
                      />
                      <div class="settings-v2-provider-copy">
                        <div class="settings-v2-provider-main">
                          <span class="settings-v2-provider-name">{language.t("provider.custom.openai.title")}</span>
                          <Tag>{language.t("settings.providers.tag.custom")}</Tag>
                        </div>
                        <p class="settings-v2-provider-description">
                          {language.t("provider.custom.openai.description")}
                        </p>
                      </div>
                    </div>
                    <ButtonV2
                      size="normal"
                      variant="neutral"
                      icon="plus"
                      onClick={() => setEditingCustom({ format: "openai" })}
                    >
                      {language.t("common.connect")}
                    </ButtonV2>
                  </div>

                  <div class="settings-v2-provider-row" data-component="custom-anthropic-provider-section">
                    <div class="settings-v2-provider-lead">
                      <ProviderIcon
                        id="synthetic"
                        width={PROVIDER_ICON_SIZE}
                        height={PROVIDER_ICON_SIZE}
                        class="settings-v2-provider-icon shrink-0"
                      />
                      <div class="settings-v2-provider-copy">
                        <div class="settings-v2-provider-main">
                          <span class="settings-v2-provider-name">{language.t("provider.custom.anthropic.title")}</span>
                          <Tag>{language.t("settings.providers.tag.custom")}</Tag>
                        </div>
                        <p class="settings-v2-provider-description">
                          {language.t("provider.custom.anthropic.description")}
                        </p>
                      </div>
                    </div>
                    <ButtonV2
                      size="normal"
                      variant="neutral"
                      icon="plus"
                      onClick={() => setEditingCustom({ format: "anthropic" })}
                    >
                      {language.t("common.connect")}
                    </ButtonV2>
                  </div>
                </Show>
              </SettingsListV2>

              <Show when={!showMore() && other().length > 0}>
                <button type="button" class="settings-v2-providers-view-all" onClick={() => connect()}>
                  {language.t("dialog.provider.viewAll")}
                </button>
              </Show>
            </div>

            <Show when={showMore() && other().length > 0}>
              <div class="settings-v2-section">
                <div class="flex items-center justify-between pb-2">
                  <h3 class="settings-v2-section-title">{language.t("dialog.provider.group.other")}</h3>
                  <button
                    type="button"
                    class="text-xs font-[530] text-v2-text-text-muted hover:text-v2-text-text-base cursor-pointer"
                    onClick={() => setShowMore(false)}
                  >
                    {language.t("ui.common.showLess") ?? "Show less"}
                  </button>
                </div>

                <SettingsListV2>
                  <For each={other()}>
                    {(item) => (
                      <div class="settings-v2-provider-row">
                        <div class="settings-v2-provider-lead">
                          <ProviderIcon
                            id={item.id}
                            width={PROVIDER_ICON_SIZE}
                            height={PROVIDER_ICON_SIZE}
                            class="settings-v2-provider-icon shrink-0"
                          />
                          <div class="settings-v2-provider-copy">
                            <div class="settings-v2-provider-main">
                              <span class="settings-v2-provider-name">{item.name}</span>
                            </div>
                            <Show when={note(item.id)}>
                              {(key) => <p class="settings-v2-provider-description">{language.t(key())}</p>}
                            </Show>
                          </div>
                        </div>
                        <ButtonV2 size="normal" variant="neutral" icon="plus" onClick={() => connect(item.id)}>
                          {language.t("common.connect")}
                        </ButtonV2>
                      </div>
                    )}
                  </For>
                </SettingsListV2>
              </div>
            </Show>
          </Match>
        </Switch>
      </div>
    </>
  )
}
