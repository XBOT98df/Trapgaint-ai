import { Popover } from "@kobalte/core/popover"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { type Notification, useNotification } from "@/context/notification"
import { ServerConnection } from "@/context/server"
import { useTabs } from "@/context/tabs"
import { displayName, errorMessage } from "@/pages/layout/helpers"
import { sessionTitle } from "@/utils/session-title"
import { getRelativeTime } from "@/utils/time"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import "./notification-center.css"

export function WorkbenchNotificationCenter(props: { server: ServerConnection.Any }) {
  const language = useLanguage()
  const global = useGlobal()
  const tabs = useTabs()
  const notification = useNotification()
  const server = () => ServerConnection.key(props.server)
  const ctx = createMemo(() => global.ensureServerCtx(props.server))
  const notices = createMemo(() => notification.ensureServerState(server()))
  const [open, setOpen] = createSignal(false)
  const count = createMemo(() => notices().unreadCount())
  const label = () =>
    count()
      ? language.t("workbench.notifications.unread", { count: count() })
      : language.t("workbench.settings.notifications")
  // Keep the visible rows in place until the popover's exit animation finishes.
  const groups = createMemo<Map<string, Notification[]>>(
    (previous) => (open() ? Map.groupBy(notices().active(), (item) => item.directory ?? SYSTEM_WORKSPACE) : previous),
    new Map(),
  )
  const projectName = (directory: string) => {
    if (directory === SYSTEM_WORKSPACE) return language.t("workbench.brand")
    const project = ctx()
      .projects.list()
      .find((project) => project.worktree === directory)
    return displayName(project ?? { worktree: directory })
  }
  const select = (item: Notification) => {
    notices().markViewed(item)
    setOpen(false)
    if (item.directory && item.directory !== SYSTEM_WORKSPACE) {
      ctx().projects.open(item.directory)
      ctx().projects.touch(item.directory)
    }
    if (item.session && item.session !== "global") {
      tabs.select(tabs.addSessionTab({ server: server(), sessionId: item.session }))
      return
    }
    if (item.directory) void tabs.newDraft({ server: server(), directory: item.directory })
  }
  let panel: HTMLDivElement | undefined
  const dismiss = (item: Notification, button: HTMLButtonElement) => {
    const buttons = Array.from(panel?.querySelectorAll<HTMLButtonElement>(".wb-notification-dismiss") ?? [])
    const index = buttons.indexOf(button)
    notices().dismiss(item)
    const next = buttons[index + 1] ?? buttons[index - 1] ?? panel
    next?.focus()
  }

  return (
    <Popover open={open()} onOpenChange={setOpen} placement="bottom-end" gutter={4} modal={false}>
      <Popover.Trigger
        class="wb-action wb-notifications-trigger"
        title={label()}
        aria-label={label()}
        data-unread={count() > 0}
      >
        <span class="codicon codicon-bell" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          data-component="popover-content"
          class="wb-notifications-popover"
          ref={panel}
          tabIndex={-1}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            panel?.focus()
          }}
        >
          <header class="wb-notifications-header">
            <Popover.Title aria-label={label()}>
              {language.t("workbench.settings.notifications")}
              <Show when={count() > 0}>
                <span class="wb-notifications-count" aria-hidden="true">
                  {count().toLocaleString(language.intl())}
                </span>
              </Show>
            </Popover.Title>
            <Show when={groups().size}>
              <button
                type="button"
                class="wb-notifications-clear"
                onClick={() => {
                  notices().dismissAll()
                  panel?.focus()
                }}
              >
                {language.t("workbench.notifications.dismissAll")}
              </button>
            </Show>
          </header>
          <div class="wb-notifications-body">
            <For
              each={[...groups().keys()]}
              fallback={
                <p role="status" class="wb-notifications-empty">
                  <span class="codicon codicon-check-all" aria-hidden="true" />
                  {language.t("workbench.notifications.empty")}
                </p>
              }
            >
              {(directory) => (
                <section class="wb-notifications-group">
                  <h3 title={directory} dir="auto">
                    {projectName(directory)}
                  </h3>
                  <For each={groups().get(directory)}>{row}</For>
                </section>
              )}
            </For>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  )

  function row(item: Notification) {
    const id = createUniqueId()
    const date = new Date(item.time).toISOString()
    const title = () =>
      sessionTitle((item.session && ctx().sync.session.peek(item.session)?.title) || item.title) ||
      language.t(item.type === "error" ? "notification.session.error.title" : "workbench.newChat")
    const detail = () => {
      if (item.type === "turn-complete") return language.t("notification.session.responseReady.title")
      if (typeof item.error === "string" && item.error) return item.error
      return errorMessage(item.error, language.t("notification.session.error.fallbackDescription"))
    }
    return (
      <div class="wb-notification-row" data-unread={!item.viewed}>
        <button type="button" class="wb-notification-open" onClick={() => select(item)}>
          <Show when={!item.viewed}>
            <span class="sr-only">{language.t("workbench.sidebar.unread")}</span>
          </Show>
          <span
            class={item.type === "error" ? "codicon codicon-error" : "codicon codicon-pass"}
            aria-hidden="true"
            title={detail()}
          />
          <span class="wb-notification-subject">
            <span class="wb-notification-title" id={id} title={title()} dir="auto">
              {title()}
            </span>
          </span>
          <time dateTime={date}>{getRelativeTime(date, language.t)}</time>
          <span class={item.type === "error" ? "wb-notification-description" : "sr-only"} title={detail()} dir="auto">
            {detail()}
          </span>
        </button>
        <button
          type="button"
          class="wb-notification-dismiss"
          title={language.t("common.dismiss")}
          aria-label={language.t("common.dismiss")}
          aria-describedby={id}
          onClick={(event) => dismiss(item, event.currentTarget)}
        >
          <span class="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
    )
  }
}
