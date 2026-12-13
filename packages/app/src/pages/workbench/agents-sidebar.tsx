import { DropdownMenu } from "@trapgaint-ai/ui/dropdown-menu"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import type { Session } from "@trapgaint-ai/sdk/v2/client"
import { batch, createMemo, For, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useSettingsDialog } from "@/components/settings-dialog"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { useNotification } from "@/context/notification"
import { usePermission } from "@/context/permission"
import { usePlatform } from "@/context/platform"
import { ServerConnection, serverName } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { displayName } from "@/pages/layout/helpers"
import { createSidebarHistory } from "@/pages/layout/sidebar-history"
import { Persist, persisted } from "@/utils/persist"
import { sessionTitle, withTimestampedFallback } from "@/utils/session-title"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import { filterSidebarHistory, sidebarDefaults, type SidebarFilters, type SidebarStatus } from "./sidebar-filter"
import { SidebarFilterMenu } from "./sidebar-filter-menu"
import "./agents-sidebar.css"

type Props = {
  newAgent: () => void
  openFolder: () => void
  openSettings: () => void
  openAutomations: () => void
  openCustomize: () => void
  onOpenChat?: () => void
  activeView?: "automations" | "customize"
  currentDirectory?: string
}

const RECENT_ROWS = 5

export function AgentsSidebar(props: Props) {
  const language = useLanguage()
  const dialog = useDialog()
  const layout = useLayout()
  const platform = usePlatform()
  const sdk = useServerSDK()
  const sync = useServerSync()
  const notification = useNotification()
  const permission = usePermission()
  const history = createSidebarHistory()
  const openShortcuts = useSettingsDialog("shortcuts")
  const [state, setState] = createStore({
    collapsed: {} as Record<string, boolean>,
    limit: {} as Record<string, number>,
    now: Date.now(),
    search: "",
    showHistory: true,
  })
  const [filters, setFilters] = persisted(
    Persist.global("workbench.sidebar-filters"),
    createStore<SidebarFilters>({ ...sidebarDefaults, status: [] }),
  )
  const [setup, setSetup] = persisted(
    Persist.global("workbench.getting-started"),
    createStore({ start: 0, skipped: false }),
  )
  onMount(() => {
    const tick = window.setInterval(() => setState("now", Date.now()), 60_000)
    onCleanup(() => window.clearInterval(tick))
  })
  const openGroups = createMemo(
    () => new Map(layout.projects.list().map((project) => [history.projectKey(project.worktree), project.expanded])),
  )
  const active = createMemo(() => {
    const route = layout.route()
    return route.type === "session" ? route.sessionId : undefined
  })
  const connection = () => sdk().server
  const serverKey = () => ServerConnection.key(connection())
  const notices = () => notification.ensureServerState(serverKey()).session
  const unread = (session: Session) => notices().unseenCount(session.id) > 0
  const status = (session: Session): Exclude<SidebarStatus, "unread"> => {
    if (
      sync().session.data.permission[session.id]?.some(
        (request) => !permission.ensureServerState(serverKey()).autoResponds(request, session.directory),
      ) ||
      sync().session.data.question[session.id]?.length
    )
      return "attention"
    if (sync().session.data.session_working(session.id)) return "working"
    if (notices().all(session.id).at(-1)?.type === "error") return "error"
    return "done"
  }
  const environment = () =>
    ServerConnection.local(connection()) ? language.t("workbench.sidebar.local") : serverName(connection())
  const machineIcon = () => (ServerConnection.local(connection()) ? "computer" : "remote")
  const groupIcon = (expanded: boolean) => {
    if (filters.grouping === "updated") return "history"
    if (filters.grouping === "environment") return machineIcon()
    if (filters.grouping === "status") return "activity"
    return expanded ? "folder" : "folder-closed"
  }
  const groups = createMemo<ReturnType<typeof filterSidebarHistory>>(() => {
    if (
      !state.search.trim() &&
      !filters.status.length &&
      filters.environment === "all" &&
      filters.grouping === "repository" &&
      filters.chatOrder === "updated" &&
      filters.groupOrder === "manual"
    ) {
      return history.groups()
    }
    return filterSidebarHistory({
      repositories: history.groups(),
      projectKey: history.projectKey,
      filters,
      search: state.search,
      now: state.now,
      local: ServerConnection.local(connection()),
      environment: environment(),
      status,
      unread,
      label: (id) => language.t(`workbench.sidebar.${id}`),
    })
  })
  const keys = createMemo(() => [...groups().keys()])
  const modified = () =>
    !!state.search ||
    filters.status.length > 0 ||
    filters.environment !== "all" ||
    filters.grouping !== sidebarDefaults.grouping ||
    filters.chatOrder !== sidebarDefaults.chatOrder ||
    filters.groupOrder !== sidebarDefaults.groupOrder ||
    !filters.timestamps ||
    filters.workspace ||
    filters.machine
  const reset = () =>
    batch(() => {
      setState("search", "")
      setFilters({ ...sidebarDefaults, status: [] })
    })
  const hasRepo = () => layout.projects.list().some((project) => project.worktree !== SYSTEM_WORKSPACE)
  const hasGitHub = () => Array.from(sync().data.provider.connected).some((id) => id.startsWith("github-copilot"))
  const step = createMemo(() =>
    [hasGitHub(), hasRepo(), history.all().length > 0].findIndex(
      (complete, index) => index >= setup.start && !complete,
    ),
  )
  const digits = createMemo(() => new Intl.NumberFormat(language.intl()))
  const age = (timestamp: number) => {
    const minutes = Math.floor((state.now - timestamp) / 60_000)
    if (minutes < 1) return language.t("workbench.sidebar.now")
    if (minutes < 60) return language.t("workbench.sidebar.minutes", { count: digits().format(minutes) })
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return language.t("workbench.sidebar.hours", { count: digits().format(hours) })
    const days = Math.floor(hours / 24)
    if (days < 31) return language.t("workbench.sidebar.days", { count: digits().format(days) })
    if (days < 365) return language.t("workbench.sidebar.months", { count: digits().format(Math.floor(days / 30)) })
    return language.t("workbench.sidebar.years", { count: digits().format(Math.floor(days / 365)) })
  }
  const newChat = () => {
    props.onOpenChat?.()
    props.newAgent()
  }
  const setupLabel = () =>
    step() === 0
      ? language.t("workbench.sidebar.connectGithub")
      : step() === 1
        ? language.t("workbench.sidebar.openWorkspace")
        : language.t("workbench.sidebar.newAgent")
  const nextStep = async () => {
    if (step() === 1) return props.openFolder()
    if (step() === 2) return newChat()
    if (step() !== 0) return
    const { DialogConnectProvider, useProviderConnectController } = await import("@/components/dialog-connect-provider")
    void dialog.show(() => {
      const controller = useProviderConnectController()
      controller.select("github-copilot")
      return <DialogConnectProvider controller={controller} directory={() => props.currentDirectory} />
    })
  }

  return (
    <aside class="wb-agents-sidebar" aria-label={language.t("sidebar.nav.projectsAndSessions")}>
      <nav class="wb-agents-nav">
        <button
          type="button"
          class="wb-agents-nav-row"
          aria-current={!props.activeView && !active() ? "page" : undefined}
          onClick={newChat}
        >
          <WorkbenchIcon name="new-chat" />
          {language.t("workbench.sidebar.newAgent")}
        </button>
        <button
          type="button"
          class="wb-agents-nav-row"
          aria-current={props.activeView === "automations" ? "page" : undefined}
          onClick={props.openAutomations}
        >
          <WorkbenchIcon name="agents" />
          {language.t("workbench.sidebar.automations")}
        </button>
        <button
          type="button"
          class="wb-agents-nav-row"
          aria-current={props.activeView === "customize" ? "page" : undefined}
          onClick={props.openCustomize}
        >
          <WorkbenchIcon name="personalization" />
          {language.t("workbench.sidebar.customize")}
        </button>
      </nav>
      <div class="wb-agents-history">
        <div class="wb-agents-section">
          <h2>
            <button
              type="button"
              class="wb-agents-history-toggle"
              aria-expanded={state.showHistory}
              onClick={() => setState("showHistory", (shown) => !shown)}
            >
              {filters.grouping === "repository"
                ? language.t("workbench.sidebar.repositories")
                : language.t(`workbench.sidebar.${filters.grouping}`)}
            </button>
          </h2>
          <button
            type="button"
            class="wb-agents-icon"
            title={language.t("home.project.add")}
            aria-label={language.t("home.project.add")}
            onClick={props.openFolder}
          >
            <span class="wb-agents-add-folder" aria-hidden="true">
              <WorkbenchIcon name="folder-closed" />
              <WorkbenchIcon name="add" />
            </span>
          </button>
        </div>
        <Show when={state.showHistory}>
          <Show when={history.index.isError}>
            <div class="wb-agents-history-status" role="status">
              <span>{language.t("workbench.sidebar.historyError")}</span>
              <button type="button" onClick={() => void history.index.refetch()}>
                {language.t("workbench.sidebar.retry")}
              </button>
            </div>
          </Show>
          <For each={keys()}>
            {(key) => {
              const group = createMemo(() => groups().get(key))
              const name = () =>
                group()?.directory === SYSTEM_WORKSPACE
                  ? language.t("session.new.workspace.triggerLocal")
                  : group()?.name
              const expanded = () => {
                const directory = group()?.directory
                return (
                  (directory ? openGroups().get(history.projectKey(directory)) : undefined) ?? !state.collapsed[key]
                )
              }
              const sessions = () => group()?.sessions ?? []
              const limit = () => state.limit[key] ?? RECENT_ROWS
              const rows = createMemo(() => sessions().slice(0, limit()))
              const setExpanded = (next: boolean) => {
                const directory = group()?.directory
                if (directory && openGroups().has(history.projectKey(directory))) {
                  if (next) layout.projects.expand(directory)
                  else layout.projects.collapse(directory)
                  return
                }
                setState("collapsed", key, !next)
              }
              const newDraft = () => {
                const directory = group()?.directory
                if (!directory) return
                props.onOpenChat?.()
                setExpanded(true)
                history.newDraft(directory)
              }
              return (
                <section class="wb-agents-group">
                  <div class="wb-agents-project">
                    <button
                      type="button"
                      class="wb-agents-project-toggle"
                      title={group()?.directory}
                      aria-expanded={expanded()}
                      onClick={() => setExpanded(!expanded())}
                    >
                      <span class="wb-agents-project-glyph" aria-hidden="true">
                        <WorkbenchIcon name={groupIcon(expanded())} />
                        <WorkbenchIcon name="chevron" />
                      </span>
                      <span class="wb-agents-label">{name()}</span>
                    </button>
                    <Show when={group()?.directory}>
                      <button
                        type="button"
                        class="wb-agents-icon wb-agents-project-add"
                        aria-label={language.t("workbench.sidebar.newProjectAgent", { project: name() ?? "" })}
                        title={language.t("workbench.sidebar.newProjectAgent", { project: name() ?? "" })}
                        onClick={newDraft}
                      >
                        <WorkbenchIcon name="add" />
                      </button>
                    </Show>
                  </div>
                  <Show when={expanded()}>
                    <For
                      each={rows()}
                      fallback={<span class="wb-agents-no-chats">{language.t("workbench.sidebar.noAgents")}</span>}
                    >
                      {(session) => {
                        const title = () =>
                          sessionTitle(withTimestampedFallback(session)) || language.t("workbench.newChat")
                        const updated = session.time.updated ?? session.time.created
                        return (
                          <button
                            type="button"
                            class="wb-agents-session"
                            data-action="sidebar-session"
                            data-session-id={session.id}
                            aria-current={!props.activeView && active() === session.id ? "page" : undefined}
                            title={title()}
                            onClick={() => {
                              props.onOpenChat?.()
                              history.open(session)
                            }}
                          >
                            <span
                              class="wb-agents-state"
                              data-working={sync().session.data.session_working(session.id)}
                              data-unread={unread(session)}
                              aria-hidden="true"
                            />
                            <span class="wb-agents-label">{title()}</span>
                            <Show when={filters.workspace}>
                              <small class="wb-agents-session-workspace" title={session.directory}>
                                {displayName({ worktree: session.directory })}
                              </small>
                            </Show>
                            <Show when={filters.machine}>
                              <span class="wb-agents-machine" title={environment()}>
                                <WorkbenchIcon name={machineIcon()} />
                              </span>
                            </Show>
                            <Show when={filters.timestamps}>
                              <time dateTime={new Date(updated).toISOString()}>{age(updated)}</time>
                            </Show>
                          </button>
                        )
                      }}
                    </For>
                    <Show when={sessions().length > RECENT_ROWS}>
                      <button
                        type="button"
                        class="wb-agents-more"
                        aria-expanded={limit() > RECENT_ROWS}
                        onClick={() => setState("limit", key, limit() < sessions().length ? limit() + 20 : RECENT_ROWS)}
                      >
                        {limit() >= sessions().length
                          ? language.t("workbench.sidebar.showLess")
                          : language.t("ui.common.showMore")}
                      </button>
                    </Show>
                  </Show>
                </section>
              )
            }}
          </For>
          <Show when={!keys().length && !history.index.isLoading}>
            <Show
              when={state.search || filters.status.length || filters.environment !== "all"}
              fallback={
                <button type="button" class="wb-agents-nav-row wb-agents-empty-project" onClick={props.openFolder}>
                  <WorkbenchIcon name="folder" />
                  {language.t("workbench.sidebar.openWorkspace")}
                </button>
              }
            >
              <div class="wb-agents-history-status" role="status">
                {language.t("workbench.sidebar.noMatches")}
                <button type="button" onClick={reset}>
                  {language.t("workbench.sidebar.reset")}
                </button>
              </div>
            </Show>
          </Show>
        </Show>
      </div>
      <div class="wb-agents-footer">
        <Show when={!setup.skipped && step() >= 0}>
          <section class="wb-agents-onboarding" aria-label={language.t("workbench.sidebar.gettingStarted")}>
            <div class="wb-agents-onboarding-head">
              <span>{language.t("workbench.sidebar.gettingStarted")}</span>
              <button
                type="button"
                class="wb-agents-progress"
                title={language.t("workbench.sidebar.skipSetup")}
                aria-label={language.t("workbench.sidebar.skipSetup")}
                onClick={() => setSetup({ start: step() + 1, skipped: step() === 2 })}
              >
                <span class="wb-agents-count">
                  {language.t("workbench.sidebar.progress", {
                    step: digits().format(step() + 1),
                    total: digits().format(3),
                  })}
                </span>
                <span class="wb-agents-progress-ring" style={{ "--progress": `${(step() / 3) * 100}%` }} />
                <span class="wb-agents-skip">{language.t("workbench.sidebar.skip")}</span>
              </button>
            </div>
            <button
              type="button"
              class="wb-agents-setup-action"
              title={step() === 0 ? language.t("workbench.sidebar.githubProvider") : setupLabel()}
              onClick={() => void nextStep()}
            >
              <WorkbenchIcon name={step() === 0 ? "github" : step() === 1 ? "folder" : "new-chat"} />
              {setupLabel()}
            </button>
          </section>
        </Show>
        <div class="wb-agents-footer-row">
          <DropdownMenu placement="top-start" gutter={6}>
            <DropdownMenu.Trigger class="wb-agents-account" aria-label={language.t("workbench.sidebar.account")}>
              <img src="/Trapgaint.svg" alt="" />
              <span class="wb-agents-label">{language.t("workbench.brand")}</span>
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content class="wb-agents-account-menu">
                <DropdownMenu.Item onSelect={props.openSettings}>
                  <WorkbenchIcon name="settings" />
                  <DropdownMenu.ItemLabel>{language.t("sidebar.settings")}</DropdownMenu.ItemLabel>
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={openShortcuts}>
                  <WorkbenchIcon name="shortcuts" />
                  <DropdownMenu.ItemLabel>{language.t("settings.tab.shortcuts")}</DropdownMenu.ItemLabel>
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={() => platform.openExternal("https://trapgaint.studio/docs")}>
                  <WorkbenchIcon name="docs" />
                  <DropdownMenu.ItemLabel>{language.t("workbench.sidebar.docs")}</DropdownMenu.ItemLabel>
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  onSelect={() => platform.openExternal("https://github.com/XBOT98df/Trapgaint-ai/issues/new")}
                >
                  <WorkbenchIcon name="report" />
                  <DropdownMenu.ItemLabel>{language.t("workbench.sidebar.report")}</DropdownMenu.ItemLabel>
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu>
          <SidebarFilterMenu
            filters={filters}
            update={setFilters}
            search={state.search}
            setSearch={(search) => setState("search", search)}
            modified={modified()}
            reset={reset}
            markAllRead={() => batch(() => history.all().forEach((session) => notices().markViewed(session.id)))}
          />
        </div>
      </div>
    </aside>
  )
}
