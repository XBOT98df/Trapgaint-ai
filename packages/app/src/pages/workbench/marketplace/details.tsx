import type { Config } from "@trapgaint-ai/sdk/v2/client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, createUniqueId, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import type { PathKey } from "@/utils/path-key"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import { docs, fetchPreview, type Listing } from "./catalog"
import { Logo } from "./logo"
import { changeConnection, linkedServer, type Servers } from "./workspace"

export function Details(props: {
  item: Listing
  directory: PathKey
  config: Config
  servers: Servers
  ready: boolean
  failed: boolean
  childrenItems: Listing[]
  open: (id: string) => void
  close: () => void
  openSettings: () => void
}) {
  const language = useLanguage()
  const platform = usePlatform()
  const sdk = useServerSDK()
  const server = useServerSync()
  const tabs = useTabs()
  const cache = useQueryClient()
  const title = createUniqueId()
  let dialog!: HTMLDialogElement
  onMount(() => {
    dialog.showModal()
    onCleanup(() => dialog.close())
  })
  const preview = useQuery(() => {
    const url = props.item.preview
    return {
      queryKey: ["marketplace-preview", url],
      enabled: !!url,
      retry: false,
      staleTime: 300_000,
      queryFn: ({ signal }) => fetchPreview(url!, signal),
    }
  })
  const connection = createMemo(() => {
    if (props.item.connection) return linkedServer(props.item.connection, props.config, props.servers)
    if (!props.item.server) return
    return { name: props.item.server, status: props.servers[props.item.server], conflict: false, url: undefined }
  })
  const status = () => connection()?.status?.status
  const change = useMutation(() => ({
    mutationFn: async () => {
      const link = connection()
      if (!link || !props.ready || link.conflict) return
      const directory = props.directory
      const options = server().queryOptions
      await changeConnection({
        sdk: sdk(), directory, name: link.name, connection: props.item.connection, status: link.status?.status,
        refresh: async () => {
          await Promise.all([
            cache.invalidateQueries(options.mcp(directory)),
            cache.invalidateQueries(options.mcpResources(directory)),
          ])
        },
      })
    },
  }))
  createEffect(on(() => props.item.id, () => {
    change.reset()
    dialog.scrollTop = 0
    dialog.querySelector<HTMLElement>("[data-close]")?.focus({ preventScroll: true })
  }, { defer: true }))
  const draft = () => {
    if (props.item.prompt) return props.item.prompt
    if (status() === "connected") return language.t("market.connect.draft", { name: props.item.name })
    if (props.item.preview && preview.data) return language.t("market.draft", { text: preview.data })
  }
  const use = () => {
    const prompt = draft()
    if (!prompt) return
    void tabs.newDraft({ server: ServerConnection.key(sdk().server), directory: props.directory }, prompt)
    props.close()
  }
  const action = () => {
    if (change.isPending || status() === "pending") return language.t("common.loading")
    if (status() === "connected") return language.t("common.disconnect")
    if (status() === "needs_auth") return language.t("market.connect.auth")
    if (status() === "failed") return language.t("market.connect.retry")
    return language.t("common.connect")
  }
  return (
    <dialog class="wb-market-dialog" ref={dialog} aria-labelledby={title} onCancel={props.close} onClick={(e) => {
      if (e.target === dialog) props.close()
    }}>
      <div class="wb-market-panel">
        <div class="wb-market-dialog-head">
          <Show when={props.item.parent}>{(parent) => (
            <button type="button" class="wb-market-icon" aria-label={language.t("workbench.customize.plugins")} onClick={() => props.open(parent())}>
              <i class="codicon codicon-arrow-left" aria-hidden="true" />
            </button>
          )}</Show>
          <Logo item={props.item} />
          <div>
            <h2 dir="auto" id={title}>{props.item.name}</h2>
            <span>{language.t(`workbench.customize.${props.item.kind}`)}</span>
          </div>
          <button type="button" data-close class="wb-market-icon" aria-label={language.t("common.close")} onClick={props.close}><i class="codicon codicon-close" aria-hidden="true" /></button>
        </div>
        <Show when={props.item.description}><p dir="auto">{props.item.description}</p></Show>
        <div class="wb-market-links">
          <For each={props.item.links}>{(link) => (
            <button type="button" onClick={() => platform.openExternal(link.url)}>
              {language.t("market.source.link", { source: language.t(`market.source.${link.source}`) })}
              <i class="codicon codicon-link-external" aria-hidden="true" />
            </button>
          )}</For>
          <Show when={!props.item.links.length || status() === "needs_client_registration"}>
            <button type="button" onClick={() => platform.openExternal(`https://trapgaint.bond/docs/${docs[props.item.kind]}`)}>
              {language.t("workbench.customize.docs")}<i class="codicon codicon-link-external" aria-hidden="true" />
            </button>
          </Show>
        </div>
        <Show when={connection()}>{(link) => (
          <section class="wb-market-connection">
            <div>
              <h3>{language.t("market.connection")}</h3>
              <Show when={status()}>{(value) => <span role="status" class="wb-market-state" data-status={value()}><i />{language.t(`market.status.${value()}`)}</span>}</Show>
            </div>
            <code dir="ltr">{link().url ?? link().name}</code>
            <p>{language.t("market.workspace")} <bdi>{props.directory === SYSTEM_WORKSPACE ? language.t("workbench.customize.global") : props.directory}</bdi></p>
            <p role="status">
              <Switch fallback={language.t("market.connect.hint")}>
                <Match when={props.failed}>{language.t("market.connect.check")}</Match>
                <Match when={!props.ready}>{language.t("common.loading")}</Match>
                <Match when={link().conflict}>{language.t("market.connect.conflict")}</Match>
                <Match when={status() === "connected"}>{language.t("market.connect.ready")}</Match>
                <Match when={status() === "needs_auth"}>{language.t("market.connect.authHint")}</Match>
                <Match when={status() === "needs_client_registration"}>{language.t("workbench.settings.mcpRegistration")}</Match>
                <Match when={!props.item.connection}>{language.t("market.connect.local")}</Match>
              </Switch>
            </p>
            <Show when={change.isError}><p role="alert">{language.t("market.connect.failed")}</p></Show>
          </section>
        )}</Show>
        <Show when={props.item.connection && props.item.kind === "plugins" && !status()}><p class="wb-market-note">{language.t("market.external")}</p></Show>
        <Show when={props.item.preview}>
          <h3>{language.t("market.preview")}</h3>
          <Show when={!preview.isError} fallback={<p role="alert">{language.t("market.preview.error")}</p>}>
            <Show when={preview.data} fallback={<span role="status">{language.t("common.loading")}</span>}>
              <pre tabindex="0" dir="auto">{preview.data}</pre>
              <p class="wb-market-note">{language.t("market.preview.hint")}</p>
            </Show>
          </Show>
        </Show>
        <Show when={props.childrenItems.length}>
          <h3>{language.t("market.contents")}</h3>
          <div class="wb-market-contents">
            <For each={props.childrenItems}>{(child) => (
              <button type="button" onClick={() => props.open(child.id)}><span dir="auto">{child.name}</span><small>{language.t(`workbench.customize.${child.kind}`)}</small><i class="codicon codicon-chevron-right" aria-hidden="true" /></button>
            )}</For>
          </div>
        </Show>
        <Show when={!props.childrenItems.length && !props.item.preview && !connection() && props.item.links.length}>
          <p class="wb-market-note">{language.t("market.unavailable")}</p>
        </Show>
        <Show when={connection() || draft() || !props.item.links.length}>
          <footer>
            <Show when={!props.item.links.length || status() === "needs_client_registration"}>
              <button type="button" class="wb-market-button" onClick={() => { props.close(); props.openSettings() }}>{language.t("sidebar.settings")}</button>
            </Show>
            <Show when={connection() && !connection()?.conflict && status() !== "needs_client_registration"}>
              <button class="wb-market-button" type="button" disabled={change.isPending || !props.ready || status() === "pending" || (!status() && !props.item.connection)} data-primary={status() !== "connected"} onClick={() => change.mutate()}>{action()}</button>
            </Show>
            <Show when={draft()}>
              <button class="wb-market-button" type="button" data-primary="true" disabled={change.isPending} onClick={use}>
                {language.t("market.chat")}<i aria-hidden="true" class="codicon codicon-arrow-right" />
              </button>
            </Show>
          </footer>
        </Show>
      </div>
    </dialog>
  )
}
