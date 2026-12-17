import { DropdownMenu } from "@trapgaint-ai/ui/dropdown-menu"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { createMemo, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { pathKey } from "@/utils/path-key"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import { catalog, docs, featured, fetchCatalog, fetchContents, filterListings, sections, sources, type Listing, type Section, type Source } from "./catalog"
import { installedListings, linkedServer } from "./workspace"
import { Logo } from "./logo"
import { Details } from "./details"
import "./marketplace.css"

const pageSize = 24

export function Marketplace(props: { directory?: string; openSettings: () => void }) {
  const language = useLanguage()
  const platform = usePlatform()
  const server = useServerSync()
  const sdk = useServerSDK()
  const cache = useQueryClient()
  const [state, set] = createStore({
    installed: false,
    scope: "all" as "all" | "global",
    source: "all" as "all" | Source,
    kind: "all" as "all" | Section,
    query: "",
    offset: 0,
    limit: pageSize,
    selected: "",
  })
  const global = () => state.installed && state.scope === "global"
  const directory = () => pathKey(global() ? SYSTEM_WORKSPACE : props.directory ?? SYSTEM_WORKSPACE)
  const workspace = createMemo(() => props.directory && !global() ? server().ensureDirSyncContext(props.directory) : undefined)
  const config = () => workspace()?.data.config ?? server().data.config
  const connections = useQuery(() => ({
    ...server().queryOptions.mcp(directory()),
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    refetchInterval: sdk().protocolKind() === "v1" ? 15_000 : false,
    retry: false,
  }))
  const library = useQuery(() => {
    const client = sdk()
    const dir = directory()
    return {
      queryKey: [client.scope, dir, "marketplace", "library"],
      enabled: state.installed,
      refetchOnMount: true,
      refetchOnWindowFocus: true,
      retry: false,
      queryFn: async ({ signal }) => {
        if (await client.protocol === "v1") {
          const skills = await client.client.app.skills({ directory: dir }, { signal, throwOnError: true })
          return { skills: skills.data, plugins: [] as string[] }
        }
        const location = { directory: dir }
        const [skills, plugins] = await Promise.all([client.api.skill.list({ location }, { signal }), client.api.plugin.list({ location }, { signal })])
        return { skills: skills.data, plugins: plugins.data.map((item) => item.id) }
      },
    }
  })
  const feeds = sources.map((source) => {
    const options = {
      refetchOnMount: true,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: false,
    }
    const plugins = useQuery(() => ({
      ...options,
      queryKey: ["marketplace", source, "plugins"],
      enabled: !state.installed,
      staleTime: 60_000,
      refetchInterval: 300_000,
      queryFn: ({ signal }) => fetchCatalog(source, signal),
    }))
    const contents = useQuery(() => ({
      ...options,
      queryKey: ["marketplace", source, "contents"],
      enabled: !state.installed,
      staleTime: 900_000,
      gcTime: 1_800_000,
      refetchInterval: 1_800_000,
      queryFn: ({ signal }) => fetchContents(source, signal),
    }))
    return { source, plugins, contents }
  })
  const active = createMemo(() => feeds.filter((feed) => state.source === "all" || feed.source === state.source))
  const refreshing = () => state.installed ? library.isFetching || connections.isFetching : active().some((feed) => feed.plugins.isFetching || feed.contents.isFetching)
  const loading = () => state.installed ? library.isLoading || connections.isLoading : active().some((feed) => feed.plugins.isLoading || feed.contents.isLoading)
  const refresh = () => {
    if (!state.installed) void cache.invalidateQueries({ queryKey: ["marketplace"] })
    if (state.installed) void library.refetch()
    void connections.refetch()
  }
  const items = createMemo(() => {
    if (state.installed) return installedListings({
      config: config(),
      servers: connections.data ?? {},
      skills: library.data?.skills ?? [],
      plugins: library.data?.plugins ?? [],
      agents: workspace()?.data.agent ?? [],
      commands: workspace()?.data.command ?? [],
    })
    return catalog(active().map((feed) => ({ source: feed.source, plugins: feed.plugins.data, contents: feed.contents.data }))).map((item) =>
      item.connection ? { ...item, description: language.t(`market.plugins.${item.connection}`) } : item,
    )
  })
  const itemMap = createMemo(() => new Map(items().map((item) => [item.id, item])))
  const selected = createMemo(() => itemMap().get(state.selected))
  const home = () => !state.installed && state.source === "all" && state.kind === "all" && !state.query.trim()
  const picks = createMemo(() => home() ? featured.slice(state.offset, state.offset + 3) : [])
  const matches = createMemo(() => filterListings(items(), state.kind, state.query, state.installed).filter((item) => !picks().some((id) => id === item.id)))
  const status = (item: Listing) => {
    if (item.server) return connections.data?.[item.server]?.status
    if (item.connection) return linkedServer(item.connection, config(), connections.data ?? {}).status?.status
  }
  const detail = (item: Listing) => item.description || (item.parent && item.kind !== "mcps"
    ? language.t("market.from", { plugin: itemMap().get(item.parent)?.name ?? item.slug })
    : item.category ?? language.t(`workbench.customize.${item.kind}`))
  const attribution = (item: Listing) => {
    if (state.installed) return language.t(`workbench.customize.${item.kind}`)
    if (item.links.length > 1) return language.t("market.source.both")
    return language.t(`market.source.${item.links[0].source}`)
  }
  const show = (id: string) => set("selected", id)
  const reset = () => set({ kind: "all", source: "all", scope: "all", query: "", limit: pageSize, offset: 0 })
  let search!: HTMLInputElement
  return (
    <section class="wb-page wb-market" aria-label={language.t("market.title")}>
      <div class="wb-market-body">
        <header class="wb-market-header">
          <h1>{language.t("market.title")}</h1>
          <div class="wb-market-switch">
            <For each={[false, true]}>{(installed) => (
              <button type="button" aria-pressed={state.installed === installed} onClick={() => set({ installed, limit: pageSize })}>
                {language.t(installed ? "market.installed" : "market.discover")}
              </button>
            )}</For>
          </div>
          <button class="wb-market-icon" type="button" disabled={refreshing()} aria-label={language.t("market.refresh")} title={language.t("market.refresh")} onClick={refresh}>
            <i aria-hidden="true" class="codicon codicon-refresh" classList={{ "codicon-modifier-spin": refreshing() }} />
          </button>
          <DropdownMenu placement="bottom-end">
            <DropdownMenu.Trigger class="wb-market-icon" aria-label={language.t("market.menu")}>
              <i class="codicon codicon-ellipsis" aria-hidden="true" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content class="wb-menu">
                <DropdownMenu.Item onSelect={props.openSettings}>{language.t("sidebar.settings")}</DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => platform.openExternal(`https://trapgaint.bond/docs/${docs[state.kind === "all" ? "plugins" : state.kind]}`)}>{language.t("workbench.customize.docs")}</DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => platform.openExternal("https://trapgaint.bond/plugins")}>{language.t("workbench.customize.examples")}</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu>
        </header>
        <div class="wb-market-search">
          <i class="codicon codicon-search" aria-hidden="true" />
          <input ref={search} type="search" aria-label={language.t("market.search")} placeholder={language.t("market.search")} value={state.query} onInput={(e) => set({ query: e.currentTarget.value, limit: pageSize })} />
          <Show when={state.query}>
            <button class="wb-market-icon" type="button" aria-label={language.t("market.clear")} onClick={() => { set({ query: "", limit: pageSize }); search.focus() }}>
              <i class="codicon codicon-close" aria-hidden="true" />
            </button>
          </Show>
        </div>
        <div class="wb-market-filters">
          <div class="wb-market-kinds" role="group" aria-label={language.t("market.filter")}>
            <For each={["all", ...sections] as const}>{(kind) => (
              <button type="button" aria-pressed={state.kind === kind} onClick={() => set({ kind, limit: pageSize })}>
                {language.t(kind === "all" ? "market.all" : `workbench.customize.${kind}`)}
              </button>
            )}</For>
          </div>
          <DropdownMenu placement="bottom-end">
            <DropdownMenu.Trigger class="wb-market-source" aria-label={language.t(state.installed ? "workbench.customize.scope" : "market.source.label")}>
              <i aria-hidden="true" class={state.installed ? "codicon codicon-folder" : "codicon codicon-globe"} />
              {language.t(state.installed ? `workbench.customize.${state.scope}` : `market.source.${state.source}`)}
              <i aria-hidden="true" class="codicon codicon-chevron-down" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content class="wb-menu">
                <Show when={state.installed} fallback={<For each={["all", ...sources] as const}>{(source) => (
                  <DropdownMenu.Item onSelect={() => set({ source, limit: pageSize })}>
                    {language.t(`market.source.${source}`)}
                    <Show when={state.source === source}><i class="codicon codicon-check" aria-hidden="true" /></Show>
                  </DropdownMenu.Item>
                )}</For>}>
                  <For each={["all", "global"] as const}>{(scope) => (
                    <DropdownMenu.Item onSelect={() => set({ scope, limit: pageSize })}>
                      {language.t(`workbench.customize.${scope}`)}
                      <Show when={state.scope === scope}><i class="codicon codicon-check" aria-hidden="true" /></Show>
                    </DropdownMenu.Item>
                  )}</For>
                </Show>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu>
        </div>
        <Show when={home()}>
          <div class="wb-market-heading">
            <h2>{language.t("market.featured")}</h2>
            <div class="wb-market-pager">
              <For each={[-3, 3]}>{(delta) => (
                <button type="button" class="wb-market-icon" aria-label={language.t(delta < 0 ? "market.previous" : "market.next")} onClick={() => set("offset", (n) => (n + delta + featured.length) % featured.length)}>
                  <i aria-hidden="true" class={`codicon codicon-chevron-${delta < 0 ? "left" : "right"}`} />
                </button>
              )}</For>
            </div>
          </div>
          <div class="wb-market-featured">
            <For each={picks()}>{(id) => {
              const item = () => itemMap().get(id)!
              return (
                <button type="button" class="wb-market-pick" data-feature={id} onClick={() => show(id)}>
                  <Logo item={item()} />
                  <i class="codicon codicon-arrow-right" aria-hidden="true" />
                  <strong>{item().name}</strong>
                  <span>{item().description}</span>
                </button>
              )
            }}</For>
          </div>
        </Show>
        <div class="wb-market-heading">
          <h2>{language.t(state.query.trim() ? "market.results" : state.installed ? "market.installed" : state.kind === "all" ? "market.browse" : `workbench.customize.${state.kind}`)}</h2>
          <span class="wb-market-count" aria-live="polite">{matches().length}</span>
        </div>
        <div class="wb-market-warnings" role="status">
          <Show when={!state.installed}>
            <For each={active()}>{(feed) => <Show when={feed.plugins.isError}><p>{language.t("market.source.unavailable", { source: language.t(`market.source.${feed.source}`) })}</p></Show>}</For>
            <Show when={active().some((feed) => feed.contents.isError)}><p>{language.t("market.source.contents")}</p></Show>
          </Show>
          <Show when={state.installed && library.isError}><p>{language.t("workbench.customize.skills.error")}</p></Show>
          <Show when={connections.isError}><p>{language.t("market.connect.check")}</p></Show>
        </div>
        <div class="wb-market-grid">
          <For each={matches().slice(0, state.limit)}>{(item) => (
            <button type="button" class="wb-market-entry" onClick={() => show(item.id)}>
              <Logo item={item} />
              <span class="wb-market-summary">
                <span class="wb-market-name"><strong dir="auto">{item.name}</strong><small>{attribution(item)}</small></span>
                <span dir="auto">{detail(item)}</span>
              </span>
              <Show when={status(item)} fallback={<i class={`codicon codicon-${item.connection ? "add" : "chevron-right"}`} aria-hidden="true" />}>
                {(value) => <span class="wb-market-state" data-status={value()} title={language.t(`market.status.${value()}`)}><i aria-hidden="true" /><span>{language.t(`market.status.${value()}`)}</span></span>}
              </Show>
            </button>
          )}</For>
        </div>
        <Show when={!matches().length}>
          <div class="wb-market-empty" role="status">
            <Show when={!loading()} fallback={language.t("common.loading")}>
              <i class="codicon codicon-extensions" aria-hidden="true" />
              <strong>{language.t(state.installed && !state.query ? "market.empty" : "workbench.customize.noResults")}</strong>
              <Show when={!state.query && state.installed}><p>{language.t(state.kind === "all" ? "market.empty.detail" : `workbench.customize.${state.kind}.detail`)}</p></Show>
              <button type="button" class="wb-market-button" onClick={() => { reset(); set("installed", false) }}>{language.t(state.query ? "market.reset" : "market.discover")}</button>
            </Show>
          </div>
        </Show>
        <Show when={matches().length > state.limit}>
          <button class="wb-market-button wb-market-more" type="button" onClick={() => set("limit", (n) => n + pageSize)}>{language.t("market.loadMore")}</button>
        </Show>
        <Show when={selected()}>{(item) => (
          <Details item={item()} directory={directory()} config={config()} servers={connections.data ?? {}} ready={connections.isSuccess} failed={connections.isError}
            childrenItems={items().filter((child) => child.parent === state.selected)} open={show} close={() => show("")} openSettings={props.openSettings} />
        )}</Show>
      </div>
    </section>
  )
}
