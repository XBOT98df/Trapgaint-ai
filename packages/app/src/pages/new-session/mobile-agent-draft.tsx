import type { Session } from "@trapgaint-ai/sdk/v2/client"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { useSearchParams } from "@solidjs/router"
import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js"
import { createStore } from "solid-js/store"
import { PromptInputV2Composer } from "@/components/prompt-input-v2"
import type { PromptProjectController } from "@/components/prompt-project-selector"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useNotification } from "@/context/notification"
import { usePermission } from "@/context/permission"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useTabs } from "@/context/tabs"
import { displayName } from "@/pages/layout/helpers"
import { createSidebarHistory } from "@/pages/layout/sidebar-history"
import { WorkbenchChatProject } from "@/pages/workbench/chat-targets"
import { filterSidebarHistory, sidebarDefaults } from "@/pages/workbench/sidebar-filter"
import { sessionTitle } from "@/utils/session-title"
import { getRelativeTime } from "@/utils/time"
import { MobileHistoryFilters, type MobileHistoryStatus } from "./mobile-history-filters"
import type { NewSessionDraftController } from "./new-session-draft-controller"

const pageSize = 30

export function MobileAgentDraft(props: {
  input: NewSessionDraftController["input"]
  project: PromptProjectController
}) {
  const command = useCommand()
  const dialog = useDialog()
  const language = useLanguage()
  const sync = useServerSync()
  const sdk = useServerSDK()
  const notifications = useNotification()
  const permissions = usePermission()
  const history = createSidebarHistory()
  const tabs = useTabs()
  const [search] = useSearchParams<{ draftId: string }>()
  // DraftRoute mounts this screen after resolving its draft tab.
  const [filters, setFilters] = tabs.state(tabs.draft(search.draftId!), "mobile-history", () =>
    createStore({
      workspace: "",
      status: "all" as MobileHistoryStatus,
      limits: {} as Record<string, number>,
      offset: 0,
    }),
  )
  const [now, setNow] = createSignal(Date.now())
  let list: HTMLElement | undefined
  onMount(() => {
    const restore = window.requestAnimationFrame(() => list?.scrollTo(0, filters.offset))
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    onCleanup(() => window.cancelAnimationFrame(restore))
    onCleanup(() => window.clearInterval(timer))
  })
  const serverKey = () => ServerConnection.key(sdk().server)
  const notices = () => notifications.ensureServerState(serverKey()).session
  const unread = (session: Session) => notices().unseenCount(session.id) > 0
  const status = (session: Session) => {
    const data = sync().session.data
    if (
      data.question[session.id]?.length ||
      data.permission[session.id]?.some(
        (request) => !permissions.ensureServerState(serverKey()).autoResponds(request, session.directory),
      )
    )
      return "attention"
    if (data.session_working(session.id)) return "working"
    if (notices().all(session.id).at(-1)?.type === "error") return "error"
    return "done"
  }
  const workspace = () => history.groups().get(history.projectKey(filters.workspace))
  const groups = createMemo(() => {
    const selected = workspace()
    return filterSidebarHistory({
      repositories: selected ? new Map([[filters.workspace, selected]]) : history.groups(),
      filters: { ...sidebarDefaults, grouping: "updated", status: filters.status === "all" ? [] : [filters.status] },
      search: "",
      now: now(),
      local: ServerConnection.local(sdk().server),
      environment: "",
      status,
      unread,
      label: (id) => language.t(`workbench.sidebar.${id}`),
    })
  })
  const names = createMemo(() => [...groups().keys()])
  const filtered = () => !!workspace() || filters.status !== "all"
  let filterButton: HTMLButtonElement | undefined
  function applyFilters(key: string, status: MobileHistoryStatus) {
    if (filters.workspace === key && filters.status === status) return
    setFilters({ workspace: key, status, offset: 0 })
    list?.scrollTo(0, 0)
  }

  function clearFilter(key: string, status: MobileHistoryStatus) {
    applyFilters(key, status)
    filterButton?.focus({ preventScroll: true })
  }

  return (
    <div class="wb-phone-draft">
      <header class="wb-mobile-bar wb-mobile-home-bar">
        <button
          type="button"
          class="wb-action"
          aria-label={language.t("sidebar.nav.projectsAndSessions")}
          onClick={() => command.trigger("sidebar.toggle")}
        >
          <WorkbenchIcon name="menu" />
        </button>
        <span class="wb-spacer" />
        <button
          type="button"
          class="wb-action"
          data-action="workbench-search"
          aria-label={language.t("common.search.placeholder")}
          onClick={() => command.trigger("workbench.search")}
        >
          <WorkbenchIcon name="search" />
        </button>
        <button
          ref={filterButton}
          type="button"
          class="wb-action"
          aria-label={language.t("workbench.sidebar.filter")}
          aria-haspopup="dialog"
          data-filtered={filtered() || undefined}
          onClick={(event) => {
            const trigger = event.currentTarget
            void dialog.show(() => (
              <MobileHistoryFilters
                workspace={workspace() ? filters.workspace : ""}
                status={filters.status}
                workspaces={history.keys()}
                name={(key) => history.groups().get(history.projectKey(key))?.name ?? key}
                apply={applyFilters}
                trigger={trigger}
              />
            ))
          }}
        >
          <WorkbenchIcon name="filter" />
        </button>
      </header>
      <section
        ref={list}
        class="wb-mobile-workspaces"
        onScroll={(event) => setFilters("offset", event.currentTarget.scrollTop)}
      >
        <h1>{language.t("workbench.sidebar.allWorkspaces")}</h1>
        <Show when={filtered()}>
          <div class="wb-mobile-active-filters" role="group" aria-label={language.t("workbench.sidebar.filters")}>
            <Show when={workspace()}>
              {(selected) => (
                <button
                  type="button"
                  aria-label={language.t("workbench.sidebar.clearWorkspaceFilter", { name: selected().name })}
                  onClick={() => clearFilter("", filters.status)}
                >
                  <span>{selected().name}</span>
                  <WorkbenchIcon name="close" />
                </button>
              )}
            </Show>
            <Show when={filters.status !== "all"}>
              <button
                type="button"
                aria-label={language.t("workbench.sidebar.clearStatusFilter", {
                  name: language.t(`workbench.sidebar.${filters.status}`),
                })}
                onClick={() => clearFilter(filters.workspace, "all")}
              >
                <span>{language.t(`workbench.sidebar.${filters.status}`)}</span>
                <WorkbenchIcon name="close" />
              </button>
            </Show>
          </div>
        </Show>
        <For
          each={names()}
          fallback={
            <div class="wb-mobile-history-empty" role="status">
              <Show
                when={history.index.isError}
                fallback={
                  history.index.isLoading
                    ? language.t("common.loading")
                    : language.t(filtered() ? "workbench.sidebar.noMatches" : "workbench.sidebar.noAgents")
                }
              >
                {language.t("workbench.sidebar.historyError")}
                <button type="button" onClick={() => void history.index.refetch()}>
                  {language.t("workbench.sidebar.retry")}
                </button>
              </Show>
              <Show when={filtered() && !history.index.isError && !history.index.isLoading}>
                <button type="button" onClick={() => clearFilter("", "all")}>
                  {language.t("workbench.sidebar.reset")}
                </button>
              </Show>
            </div>
          }
        >
          {(key) => {
            const group = () => groups().get(key)
            const limit = () => filters.limits[key] ?? pageSize
            return (
              <section class="wb-mobile-history-section">
                <h2>{group()?.name}</h2>
                <ul>
                  <For each={group()?.sessions.slice(0, limit())}>
                    {(session) => {
                      const activity = createMemo(() => status(session))
                      const unseen = createMemo(() => unread(session))
                      const changes = () => session.summary
                      const date = createMemo(() => {
                        const updated = new Date(session.time.updated ?? session.time.created)
                        if (Number.isFinite(updated.getTime())) return updated
                      })
                      return (
                        <li>
                          <button
                            type="button"
                            class="wb-mobile-session"
                            data-unread={unseen() || undefined}
                            onClick={() => history.open(session)}
                          >
                            <Show when={unseen()}>
                              <span class="sr-only">{language.t("workbench.sidebar.unread")}</span>
                            </Show>
                            <span class="wb-mobile-session-dot" data-status={activity()} aria-hidden="true" />
                            <span class="wb-mobile-session-copy">
                              <span class="wb-mobile-session-heading">
                                <strong>{sessionTitle(session.title) || language.t("workbench.newChat")}</strong>
                                <Show when={date()}>
                                  {(updated) => (
                                    <time
                                      dateTime={updated().toISOString()}
                                      title={updated().toLocaleString(language.intl())}
                                    >
                                      {now() - updated().getTime() < 60_000
                                        ? language.t("common.time.justNow").trim() ||
                                          language.t("workbench.sidebar.now")
                                        : getRelativeTime(updated().toISOString(), language.t)}
                                    </time>
                                  )}
                                </Show>
                              </span>
                              <small>
                                <span>{displayName({ worktree: session.directory })}</span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  {activity() === "done" && changes()?.files === 0
                                    ? language.t("session.review.noChanges")
                                    : language.t(`workbench.sidebar.${activity()}`)}
                                </span>
                                <Show when={changes()}>
                                  {(summary) => (
                                    <Show when={summary().additions || summary().deletions}>
                                      <span class="wb-mobile-session-changes">
                                        <span aria-hidden="true">· </span>
                                        <bdi dir="ltr">
                                          +{summary().additions} −{summary().deletions}
                                        </bdi>
                                      </span>
                                    </Show>
                                  )}
                                </Show>
                              </small>
                            </span>
                          </button>
                        </li>
                      )
                    }}
                  </For>
                </ul>
                <Show when={(group()?.sessions.length ?? 0) > limit()}>
                  <button
                    type="button"
                    class="wb-mobile-history-more"
                    onClick={() => setFilters("limits", key, limit() + pageSize)}
                  >
                    {language.t("common.loadMore")}
                  </button>
                </Show>
              </section>
            )
          }}
        </For>
      </section>
      <div class="wb-phone-draft-composer">
        <PromptInputV2Composer
          controller={props.input}
          phoneProject={
            <div class="wb-chat-targets">
              <WorkbenchChatProject controller={props.project} />
            </div>
          }
        />
      </div>
    </div>
  )
}
