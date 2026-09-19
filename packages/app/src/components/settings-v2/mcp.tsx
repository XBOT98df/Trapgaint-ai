import { type Component, createMemo, createResource, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Icon } from "@trapgaint-ai/ui/v2/icon"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { TextInputV2 } from "@trapgaint-ai/ui/v2/text-input-v2"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import type { Config, McpLocalConfig, McpRemoteConfig } from "@trapgaint-ai/sdk/v2/client"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { SETTINGS_EXPANDED_ENGLISH } from "@/i18n/settings-expanded"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import { DialogMcpServerV2 } from "./dialog-mcp-server-v2"
import { BUNDLE_CATALOG, PLUGIN_CATALOG, type PluginCatalogCategory, type PluginCatalogEntry } from "./mcp-catalog"
import { ExternalLink } from "../external-link"

type McpConfig = McpLocalConfig | McpRemoteConfig
type CatalogEntry = (typeof PLUGIN_CATALOG)[number] | (typeof BUNDLE_CATALOG)[number]
type Tab = "plugins" | "skills"
type Visibility = "public" | "personal"
type TranslationKey = keyof typeof SETTINGS_EXPANDED_ENGLISH

const labels = {
  pending: "common.loading",
  connected: "mcp.status.connected",
  disabled: "mcp.status.disabled",
  failed: "mcp.status.failed",
  needs_auth: "mcp.status.needs_auth",
  needs_client_registration: "mcp.status.needs_client_registration",
} as const

const categories: PluginCatalogCategory[] = [
  "featured",
  "productivity",
  "development",
  "research",
  "communication",
  "data",
  "browser",
]

const categoryKeys: Record<PluginCatalogCategory, TranslationKey> = {
  featured: "settings.expanded.plugins.category.featured",
  productivity: "settings.expanded.plugins.category.productivity",
  development: "settings.expanded.plugins.category.development",
  research: "settings.expanded.plugins.category.research",
  communication: "settings.expanded.plugins.category.communication",
  data: "settings.expanded.plugins.category.data",
  browser: "settings.expanded.plugins.category.browser",
}

export const SettingsMcpV2: Component<{ directory?: string }> = (props) => {
  const language = useLanguage()
  const sdk = useServerSDK()
  const dialog = useDialog()
  const serverSync = useServerSync()
  const [store, setStore] = createStore({
    pending: "",
    error: false,
    tab: "plugins" as Tab,
    visibility: "public" as Visibility,
    search: "",
    addOpen: false,
    pluginSource: "",
    skillSource: "",
  })

  const configured = createMemo(() =>
    Object.entries(serverSync().data.config.mcp ?? {})
      .map(([name, value]) => [name, value as McpConfig] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  )

  const openAdd = () => {
    setStore("addOpen", false)
    dialog.push(() => <DialogMcpServerV2 mode="add" />)
  }

  const openEdit = (name: string, server: McpConfig) =>
    dialog.push(() => <DialogMcpServerV2 mode="edit" name={name} server={server} />)

  const openPreset = (entry: PluginCatalogEntry) => {
    const existing = serverSync().data.config.mcp ?? {}
    let name = entry.id
    for (let i = 2; name in existing; i++) name = `${entry.id}-${i}`
    dialog.push(() => <DialogMcpServerV2 mode="add" name={name} server={entry.config} />)
  }

  const pluginPackages = createMemo(() =>
    (serverSync().data.config.plugin ?? []).map((entry) => (typeof entry === "string" ? entry : entry[0])),
  )

  const installed = (entry: CatalogEntry) =>
    entry.source === "mcp" ? entry.id in (serverSync().data.config.mcp ?? {}) : pluginPackages().includes(entry.package)

  const matches = (entry: CatalogEntry) => {
    const query = store.search.trim().toLocaleLowerCase()
    if (!query) return true
    return `${entry.name} ${entry.description} ${entry.category}`.toLocaleLowerCase().includes(query)
  }

  const catalog = createMemo(() =>
    [...PLUGIN_CATALOG, ...BUNDLE_CATALOG].filter((entry) => {
      if (store.visibility === "public" && entry.visibility !== "public") return false
      if (store.visibility === "personal" && !installed(entry)) return false
      return matches(entry)
    }),
  )

  const grouped = (category: PluginCatalogCategory) => catalog().filter((entry) => entry.category === category)
  const featured = createMemo(() => catalog().filter((entry) => entry.featured))

  const [servers, { refetch }] = createResource(
    () => (props.directory ? { directory: props.directory, sdk: sdk() } : false),
    async (source) => {
      if ((await source.sdk.protocol) === "v1")
        return (await source.sdk.client.mcp.status({ directory: source.directory }, { throwOnError: true })).data ?? {}
      const result = await source.sdk.api.mcp.list({ location: { directory: source.directory } })
      return Object.fromEntries(result.data.map((server) => [server.name, server.status]))
    },
  )

  const [skills, { refetch: refetchSkills }] = createResource(
    () => (props.directory ? { directory: props.directory, sdk: sdk() } : false),
    async (source) => {
      if ((await source.sdk.protocol) === "v1")
        return (await source.sdk.client.app.skills({ directory: source.directory }, { throwOnError: true })).data ?? []
      const result = await source.sdk.api.skill.list({ location: { directory: source.directory } })
      return result.data
    },
  )

  const visibleSkills = createMemo(() => {
    const query = store.search.trim().toLocaleLowerCase()
    return (skills() ?? []).filter((skill) => {
      if (!query) return true
      return `${skill.name} ${skill.description ?? ""} ${skill.location}`.toLocaleLowerCase().includes(query)
    })
  })

  const update = async (config: Config) => {
    if (store.pending) return
    setStore({ pending: "config", error: false })
    try {
      await serverSync().updateConfig(config)
      await refetchSkills()
    } catch {
      setStore("error", true)
    } finally {
      setStore("pending", "")
    }
  }

  const installBundle = async (entry: Extract<CatalogEntry, { source: "bundle" }>) => {
    if (installed(entry)) return
    await update({ plugin: [...(serverSync().data.config.plugin ?? []), entry.package] })
  }

  const installPluginSource = async () => {
    const value = store.pluginSource.trim()
    if (!value || pluginPackages().includes(value)) return
    setStore("pluginSource", "")
    await update({ plugin: [...(serverSync().data.config.plugin ?? []), value] })
  }

  const addSkillSource = async () => {
    const value = store.skillSource.trim()
    if (!value) return
    const current = serverSync().data.config.skills ?? {}
    const key = /^https?:\/\//i.test(value) ? "urls" : "paths"
    const next = [...(current[key] ?? [])]
    if (next.includes(value)) return
    next.push(value)
    setStore("skillSource", "")
    await update({ skills: { ...current, [key]: next } })
  }

  const remove = async (name: string) => {
    const next: Record<string, McpConfig> = {}
    for (const [key, value] of Object.entries(serverSync().data.config.mcp ?? {})) {
      if (key !== name) next[key] = value as McpConfig
    }
    await update({ mcp: next })
  }

  const removePlugin = async (name: string) => {
    await update({
      plugin: (serverSync().data.config.plugin ?? []).filter((entry) =>
        typeof entry === "string" ? entry !== name : entry[0] !== name,
      ),
    })
  }

  const toggle = async (name: string) => {
    const directory = props.directory
    const current = servers()?.[name]
    if (!directory || !current || current.status === "pending" || store.pending) return
    setStore({ pending: name, error: false })
    try {
      if (current.status === "needs_auth")
        await sdk().client.mcp.auth.authenticate({ name, directory }, { throwOnError: true })
      else if ((await sdk().protocol) === "v1") {
        if (current.status === "connected")
          await sdk().client.mcp.disconnect({ name, directory }, { throwOnError: true })
        else await sdk().client.mcp.connect({ name, directory }, { throwOnError: true })
      } else {
        if (current.status === "connected") await sdk().api.mcp.disconnect({ server: name, location: { directory } })
        else await sdk().api.mcp.connect({ server: name, location: { directory } })
      }
      await refetch()
    } catch {
      setStore("error", true)
    } finally {
      setStore("pending", "")
    }
  }

  return (
    <>
      <div class="settings-v2-tab-header settings-v2-tab-header--stacked">
        <div class="settings-v2-tab-header-row">
          <div>
            <h2 class="settings-v2-tab-title">{language.t("settings.expanded.integrations")}</h2>
            <p class="settings-v2-subtitle">{language.t("settings.expanded.plugins.description")}</p>
          </div>
          <ButtonV2
            variant="contrast"
            icon="plus"
            disabled={!!store.pending}
            onClick={() => setStore("addOpen", !store.addOpen)}
          >
            {language.t("settings.expanded.plugins.add")}
          </ButtonV2>
        </div>
        <div class="settings-v2-plugin-toolbar">
          <div class="settings-v2-plugin-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={store.tab === "plugins"}
              classList={{ "settings-v2-plugin-tab--selected": store.tab === "plugins" }}
              onClick={() => setStore("tab", "plugins")}
            >
              {language.t("settings.expanded.plugins.tab.plugins")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={store.tab === "skills"}
              classList={{ "settings-v2-plugin-tab--selected": store.tab === "skills" }}
              onClick={() => setStore("tab", "skills")}
            >
              {language.t("settings.expanded.plugins.tab.skills")}
            </button>
          </div>
          <TextInputV2
            type="search"
            appearance="base"
            value={store.search}
            onInput={(event) => setStore("search", event.currentTarget.value)}
            placeholder={language.t("settings.expanded.plugins.search")}
            aria-label={language.t("settings.expanded.plugins.search")}
          />
        </div>
      </div>
      <div class="settings-v2-tab-body settings-v2-plugins">
        <Show when={store.addOpen}>
          <div class="settings-v2-plugin-add-panel">
            <div class="settings-v2-plugin-add-row">
              <ButtonV2 variant="neutral" onClick={openAdd}>
                {language.t("settings.expanded.plugins.addMcp")}
              </ButtonV2>
              <TextInputV2
                type="text"
                appearance="base"
                value={store.pluginSource}
                onInput={(event) => setStore("pluginSource", event.currentTarget.value)}
                placeholder={language.t("settings.expanded.plugins.pluginPlaceholder")}
                aria-label={language.t("settings.expanded.plugins.pluginPlaceholder")}
              />
              <ButtonV2
                variant="neutral"
                disabled={!store.pluginSource.trim() || !!store.pending}
                onClick={() => void installPluginSource()}
              >
                {language.t("settings.expanded.plugins.installPackage")}
              </ButtonV2>
            </div>
            <p class="settings-v2-note">{language.t("settings.expanded.plugins.addDescription")}</p>
          </div>
        </Show>

        <Show when={store.tab === "plugins"}>
          <section class="settings-v2-plugin-section">
            <div class="settings-v2-plugin-filter-row">
              <h3 class="settings-v2-mcp-section-title">{language.t("settings.expanded.plugins.installed")}</h3>
              <div class="settings-v2-plugin-filters" role="group">
                <button
                  type="button"
                  classList={{ "settings-v2-plugin-filter--selected": store.visibility === "public" }}
                  onClick={() => setStore("visibility", "public")}
                >
                  {language.t("settings.expanded.plugins.public")}
                </button>
                <button
                  type="button"
                  classList={{ "settings-v2-plugin-filter--selected": store.visibility === "personal" }}
                  onClick={() => setStore("visibility", "personal")}
                >
                  {language.t("settings.expanded.plugins.personal")}
                </button>
              </div>
            </div>
            <Show
              when={configured().length > 0 || pluginPackages().length > 0}
              fallback={<p class="settings-v2-note">{language.t("settings.expanded.plugins.installedEmpty")}</p>}
            >
              <SettingsListV2>
                <For each={configured()}>
                  {([name, server]) => (
                    <SettingsRowV2
                      title={name}
                      description={server.type === "remote" ? server.url : server.command.join(" ")}
                    >
                      <div class="settings-v2-mcp-actions">
                        <ButtonV2 variant="neutral" disabled={!!store.pending} onClick={() => openEdit(name, server)}>
                          {language.t("common.edit")}
                        </ButtonV2>
                        <ButtonV2 variant="danger" disabled={!!store.pending} onClick={() => void remove(name)}>
                          {language.t("common.delete")}
                        </ButtonV2>
                      </div>
                    </SettingsRowV2>
                  )}
                </For>
                <For each={pluginPackages()}>
                  {(name) => (
                    <SettingsRowV2 title={name} description={language.t("settings.expanded.plugins.bundleDescription")}>
                      <ButtonV2 variant="danger" disabled={!!store.pending} onClick={() => void removePlugin(name)}>
                        {language.t("common.delete")}
                      </ButtonV2>
                    </SettingsRowV2>
                  )}
                </For>
              </SettingsListV2>
            </Show>
          </section>

          <Show when={store.visibility === "public"}>
            <PluginSection
              title={language.t(categoryKeys.featured)}
              entries={featured()}
              installed={installed}
              pending={!!store.pending}
              onMcp={openPreset}
              onBundle={(entry) => void installBundle(entry)}
              language={language}
            />
          </Show>
          <For each={categories.filter((category) => category !== "featured")}>
            {(category) => (
              <Show when={grouped(category).length > 0}>
                <PluginSection
                  title={language.t(categoryKeys[category])}
                  entries={grouped(category)}
                  installed={installed}
                  pending={!!store.pending}
                  onMcp={openPreset}
                  onBundle={(entry) => void installBundle(entry)}
                  language={language}
                />
              </Show>
            )}
          </For>
          <Show when={catalog().length === 0}>
            <p class="settings-v2-note">{language.t("settings.expanded.plugins.noMatches")}</p>
          </Show>
        </Show>

        <Show when={store.tab === "skills"}>
          <section class="settings-v2-plugin-section">
            <div class="settings-v2-plugin-filter-row">
              <h3 class="settings-v2-mcp-section-title">{language.t("settings.expanded.plugins.skillsInstalled")}</h3>
              <ButtonV2 variant="neutral" disabled={skills.loading} onClick={() => void refetchSkills()}>
                {language.t("settings.expanded.mcp.refresh")}
              </ButtonV2>
            </div>
            <Show when={!skills.loading} fallback={<p class="settings-v2-note">{language.t("common.loading")}</p>}>
              <Show
                when={visibleSkills().length > 0}
                fallback={<p class="settings-v2-note">{language.t("settings.expanded.plugins.skillsEmpty")}</p>}
              >
                <SettingsListV2>
                  <For each={visibleSkills()}>
                    {(skill) => (
                      <SettingsRowV2 title={skill.name} description={skill.description ?? skill.location}>
                        <Icon name="check" class="settings-v2-plugin-installed-icon" />
                      </SettingsRowV2>
                    )}
                  </For>
                </SettingsListV2>
              </Show>
            </Show>
          </section>
          <section class="settings-v2-plugin-add-panel">
            <h3 class="settings-v2-mcp-section-title">{language.t("settings.expanded.plugins.addSkillSource")}</h3>
            <div class="settings-v2-plugin-add-row">
              <TextInputV2
                type="text"
                appearance="base"
                value={store.skillSource}
                onInput={(event) => setStore("skillSource", event.currentTarget.value)}
                placeholder={language.t("settings.expanded.plugins.skillPlaceholder")}
                aria-label={language.t("settings.expanded.plugins.skillPlaceholder")}
              />
              <ButtonV2
                variant="contrast"
                disabled={!store.skillSource.trim() || !!store.pending}
                onClick={() => void addSkillSource()}
              >
                {language.t("settings.expanded.plugins.addSource")}
              </ButtonV2>
            </div>
            <p class="settings-v2-note">{language.t("settings.expanded.plugins.skillDescription")}</p>
          </section>
        </Show>

        <Show
          when={props.directory}
          fallback={<p class="settings-v2-note">{language.t("settings.expanded.mcp.noProject")}</p>}
        >
          <section class="settings-v2-plugin-section">
            <div class="settings-v2-plugin-filter-row">
              <h3 class="settings-v2-mcp-section-title">{language.t("settings.expanded.plugins.connectionStatus")}</h3>
              <ButtonV2 variant="neutral" disabled={servers.loading || !!store.pending} onClick={() => void refetch()}>
                {language.t("settings.expanded.mcp.refresh")}
              </ButtonV2>
            </div>
            <Show when={!servers.loading} fallback={<p class="settings-v2-note">{language.t("common.loading")}</p>}>
              <Show
                when={!servers.error && Object.keys(servers() ?? {}).length > 0}
                fallback={
                  <p class="settings-v2-note" role={servers.error ? "alert" : undefined}>
                    {language.t(servers.error ? "settings.expanded.mcp.error" : "settings.expanded.mcp.empty")}
                  </p>
                }
              >
                <SettingsListV2>
                  <For each={Object.entries(servers() ?? {}).sort(([a], [b]) => a.localeCompare(b))}>
                    {([name, status]) => (
                      <SettingsRowV2 title={name} description={language.t(labels[status.status])}>
                        <Switch
                          aria-label={name}
                          checked={status.status === "connected"}
                          disabled={!!store.pending || status.status === "pending"}
                          onChange={() => void toggle(name)}
                        />
                      </SettingsRowV2>
                    )}
                  </For>
                </SettingsListV2>
              </Show>
            </Show>
          </section>
        </Show>
        <Show when={store.error}>
          <p class="settings-v2-note" role="alert">
            {language.t("settings.expanded.mcp.error")}
          </p>
        </Show>
        <ExternalLink class="settings-v2-link" href="https://trapgaint.studio/docs/mcp-servers/">
          {language.t("settings.expanded.mcp.docs")}
        </ExternalLink>
      </div>
    </>
  )
}

const PluginSection: Component<{
  title: string
  entries: CatalogEntry[]
  installed: (entry: CatalogEntry) => boolean
  pending: boolean
  onMcp: (entry: PluginCatalogEntry) => void
  onBundle: (entry: Extract<CatalogEntry, { source: "bundle" }>) => void
  language: ReturnType<typeof useLanguage>
}> = (props) => (
  <section class="settings-v2-plugin-section">
    <h3 class="settings-v2-mcp-section-title">{props.title}</h3>
    <div class="settings-v2-plugin-grid">
      <For each={props.entries}>
        {(entry) => (
          <article class="settings-v2-plugin-card">
            <div class="settings-v2-plugin-card-icon">
              <Icon name={entry.icon} />
            </div>
            <div class="settings-v2-plugin-card-copy">
              <h4>{entry.name}</h4>
              <p>{entry.description}</p>
            </div>
            <ButtonV2
              variant={props.installed(entry) ? "neutral" : "contrast"}
              disabled={props.pending || props.installed(entry)}
              onClick={() => (entry.source === "mcp" ? props.onMcp(entry) : props.onBundle(entry))}
            >
              {props.installed(entry)
                ? props.language.t("settings.expanded.plugins.installedLabel")
                : props.language.t("settings.expanded.plugins.install")}
            </ButtonV2>
          </article>
        )}
      </For>
    </div>
  </section>
)
