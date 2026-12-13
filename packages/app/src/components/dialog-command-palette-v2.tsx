import { getDirectory, getFilename } from "@trapgaint-ai/core/util/path"
import { FileIcon } from "@trapgaint-ai/ui/file-icon"
import { ScrollView } from "@trapgaint-ai/ui/scroll-view"
import { Dialog, DialogBody, DialogTitle } from "@trapgaint-ai/ui/v2/dialog-v2"
import { Icon } from "@trapgaint-ai/ui/v2/icon"
import { KeybindV2 } from "@trapgaint-ai/ui/v2/keybind-v2"
import { TextInputV2 } from "@trapgaint-ai/ui/v2/text-input-v2"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { createEffect, createMemo, createResource, createUniqueId, For, Match, onCleanup, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { commandPaletteOptions, formatKeybind, formatKeybindParts, useCommand } from "@/context/command"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { displayName } from "@/pages/layout/helpers"
import { SessionTabAvatar } from "@/pages/layout/session-tab-avatar"
import { androidProjectKey, pathKey } from "@/utils/path-key"
import { sessionTitle } from "@/utils/session-title"
import { getRelativeTime } from "@/utils/time"
import { WorkbenchIcon, type WorkbenchIconName } from "./workbench-icon"
import {
  createCommandPaletteCommandEntry,
  createCommandPaletteFileEntry,
  createCommandPaletteModel,
  createServerSessionEntries,
  uniqueCommandPaletteEntries,
  type CommandPaletteEntry,
} from "./command-palette"
import "./dialog-command-palette-v2.css"
import "@/pages/workbench/search.css"

const filters = [
  { id: "all", label: "workbench.find.all" },
  { id: "chats", label: "workbench.find.chats" },
  { id: "files", label: "workbench.rail.files" },
] as const
type SearchFilter = (typeof filters)[number]["id"]

const defaultActions = ["tab.new", "project.open", "workbench.customize", "workbench.automations"]
const phoneActionIcons: Partial<Record<string, WorkbenchIconName>> = {
  "tab.new": "new-chat",
  "project.open": "folder",
  "workbench.customize": "personalization",
  "workbench.automations": "activity",
  "input.focus": "canvas",
}

function groups(entries: CommandPaletteEntry[]) {
  const map = new Map<string, CommandPaletteEntry[]>()
  for (const entry of entries) {
    const group = map.get(entry.category)
    if (!group) {
      map.set(entry.category, [entry])
      continue
    }
    group.push(entry)
  }
  return Array.from(map.entries()).map(([category, entries]) => ({ category, entries }))
}

function matchesEntry(entry: CommandPaletteEntry, query: string) {
  const value = query.toLowerCase()
  return [entry.title, entry.description, entry.category].some((text) => text?.toLowerCase().includes(value))
}

export function DialogCommandPaletteV2(props: { onOpenFile?: (path: string) => void }) {
  const palette = createCommandPaletteModel(props)
  const loadItems = async (text: string) => {
    const q = text.trim()
    if (!q) return [...palette.preferredCommandEntries(), ...palette.recentFileEntries()]

    const [files, nextSessions] = await Promise.all([palette.file.searchFiles(q), Promise.resolve(palette.sessions(q))])
    const category = palette.language.t("palette.group.files")
    return [
      ...palette.commandEntries().filter((entry) => matchesEntry(entry, q)),
      ...nextSessions,
      ...files.map((path) => createCommandPaletteFileEntry(path, category)),
    ]
  }

  return (
    <CommandPaletteView
      placeholder={palette.language.t("palette.search.placeholder")}
      loadItems={loadItems}
      highlight={palette.highlight}
      select={palette.select}
      close={palette.close}
    />
  )
}

export function DialogHomeCommandPaletteV2(props: {
  server: ServerConnection.Any
  sessionsOnly?: boolean
  agentWindow?: boolean
  directory?: string
  onOpenFile?: (path: string) => void
  onSelectSession: (entry: CommandPaletteEntry) => void
}) {
  const command = useCommand()
  const dialog = useDialog()
  const global = useGlobal()
  const language = useLanguage()
  const platform = usePlatform()
  const phone = !!props.agentWindow && platform.os === "android"
  const opener =
    phone && document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : undefined
  const serverCtx = global.ensureServerCtx(props.server)
  const state = { cleanup: undefined as (() => void) | void, committed: false }
  const commandEntries = createMemo(() => {
    const category = language.t(props.agentWindow ? "workbench.find.actions" : "palette.group.commands")
    const entries = commandPaletteOptions(command.options)
    if (!props.agentWindow) return entries.map((option) => createCommandPaletteCommandEntry(option, category))
    const options = entries.filter(
      (option) => option.onSelect && !["command.palette", "workbench.search"].includes(option.id),
    )
    return [
      ...defaultActions.flatMap((id) => options.filter((option) => option.id === id)),
      ...options.filter((option) => !defaultActions.includes(option.id)),
    ].map((option) => createCommandPaletteCommandEntry(option, category))
  })
  const sessions = createServerSessionEntries({
    server: ServerConnection.key(props.server),
    includeRecent: props.sessionsOnly || props.agentWindow,
    projectKey:
      platform.os === "android" ? (ServerConnection.builtin(props.server) ? androidProjectKey : pathKey) : undefined,
    opened: serverCtx.projects.list,
    stored: () => serverCtx.sync.data.project,
    load: (search, signal) => serverCtx.sdk.api.session.list({ parentID: null, search, limit: 50 }, { signal }),
    untitled: () => language.t(phone ? "workbench.newChat" : "command.session.new"),
    category: () => language.t(props.agentWindow ? "workbench.find.chats" : "command.category.session"),
  })

  let fileRequest: AbortController | undefined
  const files = async (query: string) => {
    fileRequest?.abort()
    const directory = props.directory
    if (!directory || !props.onOpenFile) return []
    fileRequest = new AbortController()
    const location = { directory }
    const options = { signal: fileRequest.signal }
    const request = query
      ? serverCtx.sdk.api.file.find({ location, query, type: "file", limit: 50 }, options)
      : serverCtx.sdk.api.file.list({ location, path: "" }, options)
    return request.then(
      (result) =>
        result.data
          .filter((file) => file.type === "file")
          .map((file) => createCommandPaletteFileEntry(file.path, language.t("workbench.rail.files"))),
      () => [],
    )
  }

  const highlight = (item: CommandPaletteEntry | undefined) => {
    state.cleanup?.()
    state.cleanup = undefined
    if (item?.type !== "command") return
    state.cleanup = item.option?.onHighlight?.()
  }
  const select = (item: CommandPaletteEntry | undefined) => {
    if (!item) return
    state.committed = true
    state.cleanup = undefined
    dialog.close()
    if (item.type === "command") {
      item.option?.onSelect?.("palette")
      return
    }
    if (item.type === "session") props.onSelectSession(item)
    if (item.type === "file" && item.path) props.onOpenFile?.(item.path)
  }
  const loadItems = async (text: string) => {
    const query = text.trim()
    if (props.agentWindow) {
      const [chats, paths] = await Promise.all([sessions(query), files(query)])
      const actions = commandEntries().filter((entry) => !query || matchesEntry(entry, query))
      return [...chats, ...actions, ...paths]
    }
    if (props.sessionsOnly) return sessions(query)
    if (!query) return commandEntries().slice(0, 5)
    return [...commandEntries().filter((entry) => matchesEntry(entry, query)), ...(await sessions(query))]
  }

  onCleanup(() => {
    fileRequest?.abort()
    if (state.committed) return
    state.cleanup?.()
  })

  function restoreFocus(event: Event) {
    if (
      state.committed ||
      event.defaultPrevented ||
      document.querySelector('[data-dialog-layer] [role="dialog"][data-expanded]')
    )
      return
    // Returning home or resizing the WebView can replace the button that opened search.
    const trigger =
      opener?.isConnected && opener.getClientRects().length
        ? opener
        : document.querySelector<HTMLElement>('[data-action="workbench-search"]')
    if (!trigger) return
    event.preventDefault()
    trigger.focus({ preventScroll: true })
  }

  return (
    <CommandPaletteView
      agentWindow={props.agentWindow}
      phone={phone}
      onCloseAutoFocus={phone ? restoreFocus : undefined}
      placeholder={language.t(props.sessionsOnly ? "workbench.chatHistory" : "palette.search.placeholder.home")}
      loadItems={loadItems}
      highlight={highlight}
      select={select}
      close={() => dialog.close()}
    />
  )
}

function CommandPaletteView(props: {
  agentWindow?: boolean
  phone?: boolean
  onCloseAutoFocus?: (event: Event) => void
  placeholder: string
  loadItems: (text: string) => CommandPaletteEntry[] | Promise<CommandPaletteEntry[]>
  highlight: (item: CommandPaletteEntry | undefined) => void
  select: (item: CommandPaletteEntry | undefined) => void
  close: () => void
}) {
  const language = useLanguage()
  const tabs = useTabs()
  const [state, setState] = createStore({ query: "", active: 0, filter: "all" as SearchFilter })
  const resultsID = createUniqueId()
  const rowID = (item: CommandPaletteEntry) => `${resultsID}-${encodeURIComponent(item.id)}`
  const placeholder = () =>
    props.agentWindow ? language.t(`workbench.find.${state.filter}Placeholder`) : props.placeholder
  const [entries] = createResource(
    () => state.query,
    async (query) => ({ query, items: await props.loadItems(query) }),
    { initialValue: { query: "", items: [] as CommandPaletteEntry[] } },
  )
  const groupedEntries = createMemo(() => {
    const result = entries.latest
    if (props.agentWindow && state.query !== result.query) return []
    const all = groups(uniqueCommandPaletteEntries(result.items))
    if (!props.agentWindow) return all
    if (state.filter === "all") {
      return state.query.trim() ? all : all.map((group) => ({ ...group, entries: group.entries.slice(0, 5) }))
    }
    const kind = state.filter === "chats" ? "session" : "file"
    return all.filter((group) => group.entries[0]?.type === kind)
  })
  const visibleEntries = createMemo(() => groupedEntries().flatMap((group) => group.entries))
  const activeEntry = createMemo(() => visibleEntries()[state.active])
  const openSessions = createMemo(
    () => new Set(tabs.store.flatMap((tab) => (tab.type === "session" ? [`${tab.server}\0${tab.sessionId}`] : []))),
  )
  let resultsRef: HTMLDivElement | undefined
  let searchRef: HTMLInputElement | undefined

  createEffect(() => {
    state.query
    state.filter
    visibleEntries()
    setState("active", 0)
    if (resultsRef) resultsRef.scrollTop = 0
  })

  createEffect(() => {
    props.highlight(activeEntry())
  })

  const move = (delta: -1 | 1) => {
    const count = visibleEntries().length
    if (count === 0) return
    setState("active", (index) => (index + delta + count) % count)
    requestAnimationFrame(() => {
      resultsRef?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" })
    })
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing) return
    if (event.key === "ArrowDown") {
      event.preventDefault()
      move(1)
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      move(-1)
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      props.select(activeEntry())
      return
    }
    if (event.key === "Escape") {
      event.preventDefault()
      props.close()
    }
  }

  const searchInput = () => (
    <input
      ref={searchRef}
      class="wb-agent-search-input"
      type="text"
      autofocus
      autocomplete="off"
      autocapitalize={props.phone ? "none" : undefined}
      autocorrect={props.phone ? "off" : undefined}
      enterkeyhint={props.phone ? "search" : undefined}
      spellcheck={false}
      role="combobox"
      aria-label={placeholder()}
      aria-autocomplete="list"
      aria-expanded="true"
      aria-controls={resultsID}
      aria-activedescendant={activeEntry() && rowID(activeEntry()!)}
      value={state.query}
      placeholder={props.phone && state.filter === "all" ? language.t("common.search.placeholder") : placeholder()}
      onInput={(event) => setState("query", event.currentTarget.value)}
      onKeyDown={handleKeyDown}
    />
  )

  return (
    <Dialog
      class={props.agentWindow ? "wb-agent-search" : "command-palette-v2"}
      containerClass={props.phone ? "wb-phone-search" : undefined}
      fullscreen={props.phone}
      onCloseAutoFocus={props.onCloseAutoFocus}
      size="large"
    >
      <DialogBody class="command-palette-v2-body">
        <Show
          when={props.agentWindow}
          fallback={
            <div class="command-palette-v2-search">
              <TextInputV2
                value={state.query}
                autofocus
                autocomplete="off"
                spellcheck={false}
                appearance="large"
                placeholder={props.placeholder}
                leadingIcon={<Icon name="magnifying-glass" />}
                onInput={(event) => setState("query", event.currentTarget.value)}
                onKeyDown={handleKeyDown}
              />
            </div>
          }
        >
          <Show when={props.phone} fallback={searchInput()}>
            <div class="sr-only">
              <DialogTitle>{language.t("common.search.placeholder")}</DialogTitle>
            </div>
            <div class="wb-phone-search-bar">
              <div class="wb-phone-search-field">
                <WorkbenchIcon name="search" />
                {searchInput()}
                <Show when={state.query.length > 0}>
                  <button
                    type="button"
                    class="wb-phone-search-clear"
                    aria-label={language.t("common.clear")}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => {
                      setState("query", "")
                      searchRef?.focus()
                    }}
                  >
                    <WorkbenchIcon name="close" />
                  </button>
                </Show>
              </div>
              <button type="button" class="wb-phone-search-cancel" onClick={props.close}>
                {language.t("common.cancel")}
              </button>
            </div>
          </Show>
          <div class="wb-agent-search-filters" role="group" aria-label={language.t("workbench.find.filters")}>
            <For each={filters}>
              {(filter) => (
                <button
                  type="button"
                  aria-pressed={state.filter === filter.id}
                  onClick={() => {
                    setState("filter", filter.id)
                    searchRef?.focus()
                  }}
                >
                  {language.t(filter.label)}
                </button>
              )}
            </For>
          </div>
        </Show>
        <ScrollView class="command-palette-v2-scroll" viewportRef={(el) => (resultsRef = el)}>
          <div
            id={resultsID}
            class="command-palette-v2-results"
            role="listbox"
            aria-label={placeholder()}
            aria-busy={entries.loading}
          >
            <Show
              when={visibleEntries().length > 0}
              fallback={
                <div class="command-palette-v2-state" role={props.phone ? "status" : undefined}>
                  {entries.loading ? language.t("common.loading") : language.t("palette.empty")}
                </div>
              }
            >
              <For each={groupedEntries()}>
                {(group) => (
                  <div class="command-palette-v2-group" role="group" aria-label={group.category}>
                    <Show when={group.category}>
                      <div class="command-palette-v2-group-title">{group.category}</div>
                    </Show>
                    <For each={group.entries}>
                      {(item) => (
                        <PaletteRow
                          id={rowID(item)}
                          agentWindow={props.agentWindow}
                          phone={props.phone}
                          item={item}
                          active={activeEntry()?.id === item.id}
                          language={language}
                          sessionOpen={
                            item.server && item.sessionID
                              ? openSessions().has(`${item.server}\0${item.sessionID}`)
                              : false
                          }
                          onActive={() => setState("active", visibleEntries().indexOf(item))}
                          onSelect={() => props.select(item)}
                        />
                      )}
                    </For>
                  </div>
                )}
              </For>
            </Show>
          </div>
        </ScrollView>
      </DialogBody>
    </Dialog>
  )
}

function PaletteRow(props: {
  id: string
  agentWindow?: boolean
  phone?: boolean
  item: CommandPaletteEntry
  active: boolean
  language: ReturnType<typeof useLanguage>
  sessionOpen: boolean
  onActive: () => void
  onSelect: () => void
}) {
  const session = () =>
    props.item.server && props.item.directory && props.item.sessionID
      ? { server: props.item.server, directory: props.item.directory, sessionID: props.item.sessionID }
      : undefined
  const title = () => {
    if (props.item.type === "file") return getFilename(props.item.title)
    if (props.phone && props.item.type === "session")
      return sessionTitle(props.item.title) || props.language.t("workbench.newChat")
    return props.item.title
  }
  const detail = () => {
    if (props.item.type === "file") return getDirectory(props.item.title).replace(/\/$/, "")
    if (props.phone && props.item.type === "session" && props.item.directory)
      return displayName({ worktree: props.item.directory })
  }
  const phoneIcon = () => {
    if (props.item.type === "file") return "files"
    if (props.item.type === "session") return "new-chat"
    return phoneActionIcons[props.item.option?.id ?? ""] ?? "menu"
  }

  return (
    <button
      id={props.id}
      type="button"
      class="command-palette-v2-row group"
      role="option"
      tabIndex={props.agentWindow ? -1 : undefined}
      aria-selected={props.active}
      data-active={props.active ? "" : undefined}
      data-kind={props.phone ? props.item.type : undefined}
      onMouseMove={(event) => {
        // Ignore hover from a static cursor when keyboard scrolling moves rows underneath it.
        if (event.movementX === 0 && event.movementY === 0) return
        props.onActive()
      }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onSelect}
    >
      <Switch
        fallback={
          <div class="command-palette-v2-row-main">
            <FileIcon node={{ path: props.item.path ?? "", type: "file" }} class="command-palette-v2-row-icon size-4" />
            <div class="command-palette-v2-file-path">
              <span class="command-palette-v2-file-dir">{getDirectory(props.item.path ?? "")}</span>
              <span class="command-palette-v2-file-name">{getFilename(props.item.path ?? "")}</span>
            </div>
          </div>
        }
      >
        <Match when={props.agentWindow}>
          <Show
            when={props.phone}
            fallback={
              <span
                aria-hidden="true"
                class={`codicon codicon-${props.item.type === "command" ? "run-all" : props.item.type === "session" ? "comment" : "file"}`}
              />
            }
          >
            <WorkbenchIcon name={phoneIcon()} />
          </Show>
          <span class={props.phone ? "wb-phone-search-copy" : "contents"}>
            <span class="wb-agent-search-title">{title()}</span>
            <Show when={detail()}>{(value) => <span class="wb-agent-search-path">{value()}</span>}</Show>
          </span>
          <Show when={props.item.type === "session" && props.item.updated}>
            {(updated) => (
              <span class="wb-agent-search-meta">
                {getRelativeTime(new Date(updated()).toISOString(), props.language.t)}
              </span>
            )}
          </Show>
          <Show when={!props.phone && props.item.keybind}>
            {(keybind) => <span class="wb-agent-search-meta">{formatKeybind(keybind(), props.language.t)}</span>}
          </Show>
        </Match>
        <Match when={props.item.type === "command"}>
          <div class="command-palette-v2-row-main">
            <div class="command-palette-v2-row-text">
              <span class="command-palette-v2-title">{props.item.title}</span>
              <Show when={props.item.description}>
                <span class="command-palette-v2-description">{props.item.description}</span>
              </Show>
            </div>
          </div>
          <Show when={props.item.keybind}>
            <KeybindV2 keys={formatKeybindParts(props.item.keybind ?? "", props.language.t)} variant="neutral" />
          </Show>
        </Match>
        <Match when={props.item.type === "session"}>
          <div class="command-palette-v2-row-main">
            <div class="relative shrink-0">
              <Show when={props.sessionOpen}>
                <span
                  aria-hidden="true"
                  class="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 rounded-[2px] bg-v2-background-bg-layer-04"
                  style={{ right: "calc(100% + 4px)" }}
                />
              </Show>
              <Show when={session()}>
                {(session) => (
                  <SessionTabAvatar
                    project={props.item.project}
                    directory={session().directory}
                    sessionId={session().sessionID}
                    server={session().server}
                  />
                )}
              </Show>
            </div>
            <div class="command-palette-v2-row-text">
              <span class="command-palette-v2-title" classList={{ "opacity-70": !!props.item.archived }}>
                {props.item.title}
              </span>
              <Show when={props.item.description}>
                <span class="command-palette-v2-description" classList={{ "opacity-70": !!props.item.archived }}>
                  {props.item.description}
                </span>
              </Show>
            </div>
          </div>
          <Show when={props.item.updated}>
            <span class="command-palette-v2-meta">
              {getRelativeTime(new Date(props.item.updated!).toISOString(), props.language.t)}
            </span>
          </Show>
        </Match>
      </Switch>
    </button>
  )
}
