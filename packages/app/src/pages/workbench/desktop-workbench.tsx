import "./device-actions"
import { useLocation, useNavigate, useSearchParams } from "@solidjs/router"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createResizeObserver } from "@solid-primitives/resize-observer"
import { compactSessionTitle } from "@trapgaint-ai/core/util/session-title"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { ResizeHandle } from "@trapgaint-ai/ui/resize-handle"
import { useTheme } from "@trapgaint-ai/ui/theme/context"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  on,
  onCleanup,
  onMount,
  Show,
  Suspense,
  untrack,
  type ParentProps,
} from "solid-js"
import { createStore } from "solid-js/store"
import { useDirectoryPicker } from "@/components/directory-picker"
import { useSettingsDialog } from "@/components/settings-dialog"
import { useBackgroundTasks } from "@/components/background-tasks-panel"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { ShellLoading } from "@/components/shell-loading"
import { applyPath, backPath, forwardPath, type TitlebarHistory } from "@/components/titlebar-history"
import { readSessionTabsRemovedDetail, SESSION_TABS_REMOVED_EVENT } from "@/components/titlebar-session-events"
import { WindowsAppMenu } from "@/components/windows-app-menu"
import { CommandScope, useCommand } from "@/context/command"
import { useChildSession } from "@/context/child-session"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import type { PromptSession } from "@/context/prompt"
import type { PromptModel } from "@/context/prompt-state"
import { ServerConnection, useServer } from "@/context/server"
import { ServerSDKProvider } from "@/context/server-sdk"
import { ServerSyncProvider } from "@/context/server-sync"
import { tabKey, useTabs } from "@/context/tabs"
import { displayName } from "@/pages/layout/helpers"
import { SessionDock } from "@/pages/session/session-window"
import { androidProjectKey, pathKey } from "@/utils/path-key"
import { Persist, persisted } from "@/utils/persist"
import { sessionTitle } from "@/utils/session-title"
import { UpdateNotice } from "@/components/updater-action"
import { setV2Toast, ToastRegion } from "@/utils/toast"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import { AgentsSidebar } from "./agents-sidebar"
import { AgentPages, type AgentPage } from "./agent-pages"
import { WorkbenchNotificationCenter } from "./notification-center"
import { ChatActions } from "./chat-actions"
import { AgentContextRail } from "./context-rail"
import type { SideChatContext } from "./side-chat"
import "@vscode/codicons/dist/codicon.css"
import "./workbench.css"
import "./chat.css"

const Onboarding = lazy(() => import("./onboarding"))
const sidebarWidth = 260
const SideChat = lazy(async () => {
  const { WorkbenchSideChat } = await import("./side-chat")
  return { default: WorkbenchSideChat }
})

type SplitDirection = "right" | "down"

function ChatTab(props: { title: string; side?: boolean }) {
  return (
    <span class="wb-chat-tab" title={props.title}>
      <Show when={props.side}>
        <i class="codicon codicon-comment-discussion" aria-hidden="true" />
      </Show>
      <span>{compactSessionTitle(props.title)}</span>
      <Show when={!props.side}>
        <WorkbenchIcon name="computer" />
      </Show>
    </span>
  )
}

function Action(
  props: ParentProps<{ icon?: string; label: string; click: () => void; pressed?: boolean; disabled?: boolean }>,
) {
  return (
    <button
      type="button"
      class="wb-action"
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.click}
    >
      {props.children ?? <span class={"codicon codicon-" + props.icon} aria-hidden="true" />}
    </button>
  )
}

export default function DesktopWorkbench(props: ParentProps) {
  const preferences = useSettings()
  const platform = usePlatform()
  const theme = useTheme()
  createEffect(() => {
    document.body.dataset.workbenchTheme = theme.mode()
    if (preferences.appearance.uiFont().trim()) document.body.style.setProperty("--wb-font", "var(--font-family-sans)")
    else document.body.style.removeProperty("--wb-font")
    setV2Toast(platform.os === "android" ? true : "workbench")
  })
  onCleanup(() => {
    delete document.body.dataset.workbenchTheme
    document.body.style.removeProperty("--wb-font")
  })

  return (
    <Show when={preferences.onboarding.ready()} fallback={<ShellLoading />}>
      <Show when={preferences.onboarding.pending()} fallback={<AgentWorkspace>{props.children}</AgentWorkspace>}>
        <Suspense fallback={<ShellLoading />}>
          <Onboarding />
        </Suspense>
      </Show>
    </Show>
  )
}

function AgentWorkspace(props: ParentProps) {
  const command = useCommand()
  const dialog = useDialog()
  const global = useGlobal()
  const layout = useLayout()
  const language = useLanguage()
  const location = useLocation()
  const navigate = useNavigate()
  const pickDirectory = useDirectoryPicker()
  const platform = usePlatform()
  const mobile = platform.os === "android"
  const server = useServer()
  const settings = useSettingsDialog()
  const userSettings = useSettings()
  const tabs = useTabs()
  const theme = useTheme()
  const bgTasks = useBackgroundTasks()
  const childSession = useChildSession()
  const [search, setSearch] = useSearchParams<{ agentView?: string }>()
  const page = createMemo<AgentPage | undefined>(() => {
    const value = search.agentView
    return value === "automations" || value === "customize" ? value : undefined
  })
  const showPage = (agentView?: AgentPage) => {
    if (mobile) setDrawer()
    setSearch({ agentView: agentView ?? null })
  }
  const [prefs, setPrefs] = persisted(
    Persist.window("agent-window"),
    createStore({
      sidebar: true,
      width: sidebarWidth,
      compactApps: false,
    }),
  )
  const [view, setView] = createStore({
    width: window.innerWidth,
    detail: undefined as "split" | "expanded" | undefined,
    drawer: undefined as "agents" | "context" | undefined,
    file: undefined as { path: string } | undefined,
    split: undefined as { server: ServerConnection.Key; directory: string; model?: PromptModel } | undefined,
    direction: "right" as SplitDirection,
    ratio: 50,
    sideFocused: false,
    sideContext: undefined as SideChatContext | undefined,
    panelWidth: 0,
    panelHeight: 0,
  })
  makeEventListener(window, "resize", () => setView("width", window.innerWidth))
  const maxWidth = () => Math.max(210, Math.min(400, Math.floor(view.width * 0.55)))
  const width = () => Math.max(210, Math.min(prefs.width, maxWidth()))
  const sidebar = () => (mobile ? view.drawer === "agents" : true)
  let drawerTrigger: HTMLElement | undefined
  const setDrawer = (next?: "agents" | "context", restoreFocus = false) => {
    if (next && !view.drawer && document.activeElement instanceof HTMLElement) drawerTrigger = document.activeElement
    setView("drawer", next)
    if (next)
      queueMicrotask(() =>
        document.querySelector<HTMLElement>(".wb-drawer-heading button, .wb-context-heading button")?.focus(),
      )
    if (!next && restoreFocus) queueMicrotask(() => drawerTrigger?.focus({ preventScroll: true }))
  }
  const toggleSidebar = () => {
    if (mobile) return setDrawer(sidebar() ? undefined : "agents", sidebar())
  }
  const route = layout.route
  const connection = createMemo(() => {
    const current = route()
    const key = current.type === "home" ? server.key : (current.server ?? server.key)
    return global.servers.list().find((item) => ServerConnection.key(item) === key)
  })
  const ctx = createMemo(() => {
    const target = connection()
    return target && global.ensureServerCtx(target)
  })
  const session = createMemo(() => {
    const current = route()
    if (current.type === "session") return ctx()?.sync.session.peek(current.sessionId)
  })
  const currentTab = createMemo(() => {
    const current = route()
    if (current.type === "draft")
      return tabs.store.find((tab) => tab.type === "draft" && tab.draftID === current.draftID)
    if (current.type !== "session") return
    return tabs.store.find(
      (tab) => tab.type === "session" && tab.sessionId === current.sessionId && tab.server === current.server,
    )
  })
  const directory = createMemo(() => {
    const tab = currentTab()
    const path =
      tab?.type === "draft"
        ? (tab.worktree ?? tab.directory)
        : (session()?.directory ?? (tab && tabs.info[tabKey(tab)]?.directory))
    return path && path !== SYSTEM_WORKSPACE ? path : undefined
  })
  const phoneProjectName = () => {
    const path = directory()
    if (!path) return
    const target = connection()
    const projectKey = target && ServerConnection.builtin(target) ? androidProjectKey : pathKey
    const key = projectKey(path)
    const project = ctx()
      ?.projects.list()
      .find((item) => [item.worktree, ...(item.sandboxes ?? [])].some((worktree) => projectKey(worktree) === key))
    return displayName(project ?? { worktree: path })
  }
  const isSession = () => route().type === "session"
  const selectedSide = () => (view.split && view.sideFocused && !page() ? view.sideContext : undefined)
  const sideConnection = createMemo(() =>
    global.servers
      .list()
      .find((item) => ServerConnection.key(item) === (view.sideContext?.server ?? view.split?.server)),
  )
  const activeConnection = () => (selectedSide() ? sideConnection() : connection())
  const activeDirectory = () => {
    const side = selectedSide()
    const path = side ? side.directory : directory()
    return path === SYSTEM_WORKSPACE ? undefined : path
  }
  const dockView = layout.view("")
  const activeSessionOpen = () => {
    const side = selectedSide()
    return side ? !!side.session : isSession()
  }
  const sessionWindowOpen = () =>
    !mobile &&
    !page() &&
    activeSessionOpen() &&
    ((userSettings.general.newLayoutDesigns() &&
      (dockView.terminal.opened() || dockView.reviewPanel.opened() || dockView.preview.opened() || bgTasks.opened())) ||
      childSession.opened())
  const apps = () => (mobile ? page() !== "automations" && view.drawer === "context" : !page() && !sessionWindowOpen())
  const workspaceWidth = () => view.width - width()
  const splitRight = () => !!view.split && !page() && view.direction === "right"
  const narrowApps = () => workspaceWidth() < 880 || splitRight()
  const compactApps = () => !mobile && (narrowApps() || prefs.compactApps)
  const dock = {
    wide: () => !mobile && workspaceWidth() >= (splitRight() ? 1080 : 680),
    expanded: () => view.detail === "expanded",
    toggle: () => setView("detail", view.detail === "expanded" ? "split" : "expanded"),
  }
  const fullContext = () => apps() && (mobile || (!!view.detail && (!dock.wide() || dock.expanded())))
  const closeSessionWindows = () => {
    dockView.terminal.close()
    dockView.reviewPanel.close()
    dockView.preview.close()
    bgTasks.setOpened(false)
    childSession.close()
  }
  const closeApps = () => {
    setView("file", undefined)
    if (mobile) setDrawer(undefined, true)
  }
  const toggleApps = () => {
    if (!mobile) return
    if (apps()) return closeApps()
    setDrawer("context")
  }
  const activeKey = () => {
    const current = route()
    return current.type === "session" ? current.sessionId : current.type === "draft" ? current.draftID : undefined
  }
  createEffect(on(activeKey, () => setView({ file: undefined, drawer: undefined })))
  createEffect(() => {
    if (sessionWindowOpen() && view.file) setView("file", undefined)
  })
  let phoneHomeDraft: string | undefined
  createEffect(() => {
    const tab = currentTab()
    if (tab && tabs.ready()) tabs.remember(tab)
    if (mobile && tab?.type === "draft") phoneHomeDraft = tab.draftID
  })
  makeEventListener(window, SESSION_TABS_REMOVED_EVENT, (event) => {
    const detail = readSessionTabsRemovedDetail(event)
    if (detail) tabs.removeSessions(detail)
  })
  const openFolder = () => {
    const target = connection()
    if (!target) return
    if (mobile) setDrawer()
    pickDirectory({
      server: target,
      title: language.t("workbench.openProject"),
      onSelect: (result) => {
        const dir = Array.isArray(result) ? result[0] : result
        if (!dir) return
        const projects = global.ensureServerCtx(target).projects
        projects.open(dir)
        projects.touch(dir)
        void tabs.newDraft({ server: ServerConnection.key(target), directory: dir })
      },
    })
  }
  const newAgent = () => {
    const target = connection()
    if (!target) return
    const tab = currentTab()
    const model = tab && tabs.stateValue<PromptSession>(tab, "prompt")?.model.current()
    if (mobile) {
      setDrawer()
      if (page()) showPage()
    }
    void tabs.newDraft(
      {
        server: ServerConnection.key(target),
        directory: directory() ?? ServerConnection.defaultDirectory(target) ?? SYSTEM_WORKSPACE,
      },
      "",
      model,
    )
  }
  const phoneBack = () => {
    if (view.drawer === "context") return closeApps()
    if (view.drawer) return setDrawer(undefined, true)
    if (page()) return showPage()
    const target = connection()
    if (!target) return
    const key = ServerConnection.key(target)
    const draft =
      tabs.store.findLast((item) => item.type === "draft" && item.server === key && item.draftID === phoneHomeDraft) ??
      tabs.store.findLast((item) => item.type === "draft" && item.server === key)
    if (draft) return tabs.select(draft)
    newAgent()
  }
  if (mobile && platform.onSystemBack) {
    const register = platform.onSystemBack
    // Register the route first so sheets opened inside a restored chat get Back first.
    onCleanup(
      register(() => {
        if (!isSession()) return false
        phoneBack()
        return true
      }),
    )
    createEffect(() => {
      if (!view.drawer && !page()) return
      onCleanup(
        register(() => {
          phoneBack()
          return true
        }),
      )
    })
  }
  let primaryPane: HTMLElement | undefined
  let sidePane: HTMLElement | undefined
  let panels: HTMLDivElement | undefined
  let titlebarEl: HTMLElement | undefined
  let bodyEl: HTMLDivElement | undefined
  const [titlebarSplitLines, setTitlebarSplitLines] = createSignal<number[]>([])
  const splitLineTargets = () => {
    if (!bodyEl) return []
    const sessionWindow = bodyEl.querySelector<HTMLElement>(
      '[data-component="session-panels"][data-mode="split"] > [data-component="session-window"]',
    )
    const contextColumn = bodyEl.querySelector<HTMLElement>(".wb-apps-column:has(.wb-context-rail[data-pane])")
    return [sessionWindow, contextColumn].filter(
      (target): target is HTMLElement => !!target && !target.closest('[data-split="down"] > [data-pane="secondary"]'),
    )
  }
  const syncTitlebarSplitLines = () => {
    if (mobile || !titlebarEl || !bodyEl || page() || fullContext()) {
      setTitlebarSplitLines([])
      return
    }
    const bar = titlebarEl.getBoundingClientRect()
    if (bar.width <= 0) {
      setTitlebarSplitLines([])
      return
    }
    const rtl = language.direction() === "rtl"
    const next = splitLineTargets()
      .map((target) => {
        const rect = target.getBoundingClientRect()
        if (rect.width <= 0) return
        const left = rtl ? rect.right - bar.left - 1 : rect.left - bar.left
        if (left < 0 || left >= bar.width) return
        return left
      })
      .filter((left): left is number => left !== undefined)
    setTitlebarSplitLines((prev) =>
      prev.length === next.length && prev.every((value, idx) => value === next[idx]) ? prev : next,
    )
  }
  onMount(() => {
    if (mobile || !bodyEl || !titlebarEl) return
    const observed = new Set<HTMLElement>()
    const refresh = () => {
      const next = new Set(splitLineTargets())
      for (const el of observed) {
        if (next.has(el)) continue
        resize.unobserve(el)
        observed.delete(el)
      }
      for (const el of next) {
        if (observed.has(el)) continue
        resize.observe(el)
        observed.add(el)
      }
      syncTitlebarSplitLines()
    }
    const resize = new ResizeObserver(refresh)
    resize.observe(bodyEl)
    resize.observe(titlebarEl)
    const mutation = new MutationObserver(refresh)
    mutation.observe(bodyEl, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-mode", "data-pane", "hidden", "style"],
    })
    refresh()
    onCleanup(() => {
      resize.disconnect()
      mutation.disconnect()
    })
  })
  createEffect(() => {
    page()
    fullContext()
    view.split
    language.direction()
    queueMicrotask(syncTitlebarSplitLines)
  })
  createResizeObserver(
    () => panels,
    ({ width, height }) => {
      if (width && height) setView({ panelWidth: width, panelHeight: height })
    },
  )
  const splitLength = () => (view.direction === "right" ? view.panelWidth : view.panelHeight)
  const primarySize = () => (splitLength() * view.ratio) / 100
  const openSplit = (direction: SplitDirection) => {
    if (mobile) return
    const target = connection()
    if (!target) return
    const tab = currentTab()
    const model = tab && tabs.stateValue<PromptSession>(tab, "prompt")?.model.current()
    setView({
      split: view.split ?? { server: ServerConnection.key(target), directory: directory() ?? SYSTEM_WORKSPACE, model },
      sideFocused: true,
      direction,
      ratio: 50,
    })
    if (page()) showPage()
    requestAnimationFrame(() => sidePane?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus())
  }
  const closeSplit = () => {
    setView({ split: undefined, sideFocused: false, sideContext: undefined })
    requestAnimationFrame(() => primaryPane?.querySelector<HTMLElement>('[contenteditable="true"]')?.focus())
  }
  const [history, setHistory] = createStore<TitlebarHistory>({ stack: [], index: 0, action: undefined })
  createEffect(() => {
    const path = location.pathname + location.search + location.hash
    untrack(() => {
      const next = applyPath(history, path)
      if (next !== history) setHistory(next)
    })
  })
  const go = (forward: boolean) => {
    const next = forward ? forwardPath(history) : backPath(history)
    if (!next) return
    setHistory(next.state)
    navigate(next.to)
  }
  const openSearch = async () => {
    const target = activeConnection()
    if (!target) return
    if (mobile) setDrawer()
    const dir = activeDirectory()
    const side = selectedSide()
    const { DialogHomeCommandPaletteV2 } = await import("@/components/dialog-command-palette-v2")
    void dialog.show(() => (
      <DialogHomeCommandPaletteV2
        server={target}
        agentWindow
        directory={dir}
        onOpenFile={(path) => {
          if (page()) showPage()
          if (!mobile) closeSessionWindows()
          setView("file", { path })
          if (mobile) setDrawer("context")
        }}
        onSelectSession={(entry) => {
          if (!entry.sessionID || !entry.server) return
          const dir = entry.project?.worktree ?? entry.directory
          if (dir) {
            const projects = global.ensureServerCtx(target).projects
            projects.open(dir)
            projects.touch(dir)
          }
          if (side) side.selectSession(entry.sessionID)
          else tabs.select(tabs.addSessionTab({ server: entry.server, sessionId: entry.sessionID }))
        }}
      />
    ))
  }
  command.register("agent-window", () => [
    {
      id: "sidebar.toggle",
      title: language.t("command.sidebar.toggle"),
      keybind: "mod+b",
      disabled: !mobile,
      when: () => mobile,
      onSelect: toggleSidebar,
    },
    {
      id: "workbench.apps",
      title: language.t("workbench.apps"),
      disabled: !mobile || page() === "automations",
      when: () => mobile,
      onSelect: toggleApps,
    },
    { id: "workbench.search", title: language.t("workbench.search"), keybind: "mod+p", onSelect: openSearch },
    {
      id: "workbench.automations",
      title: language.t("workbench.automations"),
      onSelect: () => showPage("automations"),
    },
    {
      id: "workbench.customize",
      title: language.t("workbench.sidebar.customize"),
      onSelect: () => showPage("customize"),
    },
    { id: "project.open", title: language.t("workbench.openProject"), keybind: "mod+o", onSelect: openFolder },
    { id: "tab.new", title: language.t("workbench.newChat"), keybind: "mod+t,mod+n", onSelect: newAgent },
    {
      id: "workbench.splitRight",
      title: language.t("workbench.splitRight"),
      keybind: "mod+d",
      disabled: mobile || !!page(),
      when: () => !mobile && !page(),
      onSelect: () => openSplit("right"),
    },
    {
      id: "workbench.splitDown",
      title: language.t("workbench.splitDown"),
      keybind: "mod+shift+d",
      disabled: mobile || !!page(),
      when: () => !mobile && !page(),
      onSelect: () => openSplit("down"),
    },
    {
      id: "tab.close",
      title: language.t("command.tab.close"),
      keybind: "mod+w",
      onSelect: () => {
        if (view.split && !page()) {
          if (view.sideFocused) closeSplit()
          else view.sideContext?.moveToPrimary(closeSplit)
          return
        }
        const tab = currentTab()
        if (tab) tabs.closeTab(tabs.store.indexOf(tab))
      },
    },
    {
      id: "tab.reopenClosed",
      title: language.t("command.tab.reopenClosed"),
      keybind: "mod+shift+t",
      onSelect: tabs.reopenClosedTab,
    },
    {
      id: "common.goBack",
      title: language.t("common.goBack"),
      keybind: "mod+[",
      disabled: !history.index,
      onSelect: () => go(false),
    },
    {
      id: "common.goForward",
      title: language.t("common.goForward"),
      keybind: "mod+]",
      disabled: history.index >= history.stack.length - 1,
      onSelect: () => go(true),
    },
    ...(["light", "dark", "system"] as const).map((value) => ({
      id: "workbench.theme." + value,
      category: language.t("workbench.appearance"),
      title: language.t(`theme.scheme.${value}`),
      onSelect: () => theme.setColorScheme(value),
    })),
  ])
  const macPadding = () =>
    platform.os === "macos" && !platform.windowFullscreen?.() ? 86 / (platform.webviewZoom?.() || 1) : 8

  const panelActions = (side: boolean) => (
    <>
      <ChatActions
        panel={!!view.split}
        session={side ? view.sideContext?.session : session()}
        server={side ? sideConnection() : connection()}
        directory={side ? view.sideContext?.directory : directory()}
        split={mobile ? undefined : openSplit}
        close={view.split ? (side ? closeSplit : () => view.sideContext?.moveToPrimary(closeSplit)) : undefined}
        openSession={side ? view.sideContext?.selectSession : undefined}
      />
      <Show when={side}>
        <Action icon="close" label={language.t("workbench.chat.closePanel")} click={closeSplit} />
      </Show>
    </>
  )

  return (
    <div
      data-component="desktop-workbench"
      data-mode="agents"
      data-platform={platform.os}
      data-theme={theme.mode()}
      data-sidebar={sidebar()}
      data-compact-apps={compactApps()}
      style={{ "--wb-agents-width": width() + "px" }}
    >
      <Show when={mobile && (isSession() || page())}>
        <header class="wb-mobile-bar" inert={!!view.drawer} hidden={apps()}>
          <Action
            label={language.t("common.goBack")}
            click={() => {
              if (!platform.dispatchSystemBack?.()) phoneBack()
            }}
          >
            <WorkbenchIcon name="back" />
          </Action>
          <Show
            when={page()}
            fallback={
              <div class="wb-mobile-conversation">
                <h1 dir="auto">{sessionTitle(session()?.title) || language.t("workbench.newChat")}</h1>
                <Show when={phoneProjectName()}>{(project) => <p dir="auto">{project()}</p>}</Show>
              </div>
            }
          >
            <span class="wb-mobile-title">
              {language.t(page() === "automations" ? "workbench.automations" : "workbench.sidebar.customize")}
            </span>
          </Show>
          <Show when={page()} fallback={panelActions(false)}>
            <Action label={language.t("workbench.newChat")} click={newAgent}>
              <WorkbenchIcon name="new-chat" />
            </Action>
          </Show>
        </header>
      </Show>
      <Show when={!mobile}>
        <header ref={titlebarEl} class="wb-titlebar" data-tauri-drag-region>
          <For each={titlebarSplitLines()}>
            {(left) => <span class="wb-titlebar-split-line" style={{ left: `${left}px` }} aria-hidden="true" />}
          </For>
          <div class="wb-nav" style={{ "padding-left": macPadding() + "px" }}>
            <Show when={platform.os === "windows"}>
              <WindowsAppMenu command={command} platform={platform} variant="v2" />
            </Show>
            <Action label={language.t("common.search.placeholder")} click={openSearch}>
              <WorkbenchIcon name="search" />
            </Action>
            <span class="wb-spacer" />
            <Action label={language.t("common.goBack")} disabled={!history.index} click={() => go(false)}>
              <WorkbenchIcon name="back" />
            </Action>
            <Action
              label={language.t("common.goForward")}
              disabled={history.index >= history.stack.length - 1}
              click={() => go(true)}
            >
              <WorkbenchIcon name="back" class="wb-icon-mirrored" />
            </Action>
          </div>
          <div
            class="wb-main-bar"
            style={{ flex: splitRight() ? "0 0 " + primarySize() + "px" : undefined }}
            onPointerDown={() => setView("sideFocused", false)}
          >
            <Show when={!page() && (isSession() || view.split)}>
              <ChatTab title={sessionTitle(session()?.title) || language.t("workbench.newAgent")} />
            </Show>
            <span class="wb-spacer" />
            <Show when={!page()}>{panelActions(false)}</Show>
            <Show when={connection()}>{(target) => <WorkbenchNotificationCenter server={target()} />}</Show>
          </div>
          <Show when={splitRight()}>
            <div class="wb-main-bar wb-secondary-bar" onPointerDown={() => setView("sideFocused", true)}>
              <ChatTab
                side
                title={sessionTitle(view.sideContext?.session?.title) || language.t("workbench.rail.sideChat")}
              />
              <span class="wb-spacer" />
              {panelActions(true)}
            </div>
          </Show>
          <Show when={platform.os === "windows"}>
            <div class="wb-captions">
              <Action
                icon="chrome-minimize"
                label={language.t("desktop.menu.minimize")}
                click={() => void platform.runDesktopMenuAction?.("window.minimize")}
              />
              <Action
                icon="chrome-maximize"
                label={language.t("desktop.menu.maximize")}
                click={() => void platform.runDesktopMenuAction?.("window.toggleMaximize")}
              />
              <Action
                icon="chrome-close"
                label={language.t("common.close")}
                click={() => void platform.runDesktopMenuAction?.("window.close")}
              />
            </div>
          </Show>
        </header>
      </Show>
      <div ref={bodyEl} class="wb-body" data-context-full={fullContext()}>
        <Show when={view.drawer === "agents"}>
          <button
            type="button"
            class="wb-drawer-scrim"
            tabIndex={-1}
            aria-label={language.t("common.close")}
            onClick={() => setDrawer(undefined, true)}
          />
        </Show>
        <Show when={sidebar()}>
          <div
            class="wb-agent-rail"
            role={mobile ? "dialog" : undefined}
            aria-modal={mobile || undefined}
            aria-label={mobile ? language.t("sidebar.nav.projectsAndSessions") : undefined}
          >
            <Show when={mobile}>
              <div class="wb-drawer-heading">
                <strong>{language.t("workbench.brand")}</strong>
                <Action label={language.t("common.search.placeholder")} click={openSearch}>
                  <WorkbenchIcon name="search" />
                </Action>
                <Action label={language.t("common.close")} click={() => setDrawer(undefined, true)}>
                  <WorkbenchIcon name="close" />
                </Action>
              </div>
            </Show>
            <AgentsSidebar
              newAgent={newAgent}
              openFolder={openFolder}
              openSettings={() => {
                if (mobile) setDrawer()
                settings()
              }}
              currentDirectory={directory()}
              activeView={page()}
              openAutomations={() => showPage("automations")}
              openCustomize={() => showPage("customize")}
              onOpenChat={() => {
                setView("sideFocused", false)
                showPage()
              }}
            />
            <Show when={!mobile}>
              <ResizeHandle
                direction="horizontal"
                class="wb-divider"
                edge="end"
                size={width()}
                min={210}
                max={maxWidth()}
                role="separator"
                tabIndex={0}
                aria-label={language.t("workbench.resizeSidebar")}
                aria-orientation="vertical"
                aria-valuenow={width()}
                aria-valuemin={210}
                aria-valuemax={maxWidth()}
                onResize={(value) => setPrefs("width", value)}
                onDblClick={() => setPrefs("width", sidebarWidth)}
                onKeyDown={(event) => {
                  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
                  event.preventDefault()
                  const step = language.direction() === "rtl" ? -16 : 16
                  setPrefs(
                    "width",
                    Math.max(210, Math.min(maxWidth(), width() + (event.key === "ArrowRight" ? step : -step))),
                  )
                }}
              />
            </Show>
          </div>
        </Show>
        <main class="wb-main" inert={!!view.drawer || fullContext()}>
          <div
            ref={panels}
            class="wb-panels"
            data-split={view.split && view.direction}
            hidden={!!page()}
            style={{ "--wb-first-pane": view.ratio + "%" }}
          >
            <section
              ref={primaryPane}
              class="wb-chat"
              data-slot="workbench-chat"
              data-pane="primary"
              data-active={!view.sideFocused}
              hidden={!!page()}
              onPointerDown={() => setView("sideFocused", false)}
              onFocusIn={() => setView("sideFocused", false)}
              aria-label={(mobile && sessionTitle(session()?.title)) || language.t("workbench.chat")}
            >
              <CommandScope.Provider value={() => !page() && !view.sideFocused}>
                <Suspense fallback={<ShellLoading />}>{props.children}</Suspense>
              </CommandScope.Provider>
              <Show when={view.split}>
                <ResizeHandle
                  class="wb-split-handle"
                  role="separator"
                  tabIndex={0}
                  edge="end"
                  direction={view.direction === "right" ? "horizontal" : "vertical"}
                  size={primarySize()}
                  min={splitLength() * 0.25}
                  max={splitLength() * 0.75}
                  aria-label={language.t("workbench.resizePanels")}
                  aria-orientation={view.direction === "right" ? "vertical" : "horizontal"}
                  aria-valuenow={Math.round(view.ratio)}
                  aria-valuemin={25}
                  aria-valuemax={75}
                  onResize={(value) => {
                    if (splitLength()) setView("ratio", (value * 100) / splitLength())
                  }}
                  onDblClick={() => setView("ratio", 50)}
                  onKeyDown={(event) => {
                    const keys = view.direction === "right" ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"]
                    if (!keys.includes(event.key)) return
                    event.preventDefault()
                    const delta = view.direction === "right" && language.direction() === "rtl" ? -5 : 5
                    setView("ratio", Math.min(75, Math.max(25, view.ratio + (event.key === keys[0] ? -delta : delta))))
                  }}
                />
              </Show>
            </section>
            <Show when={view.split}>
              {(side) => (
                <section
                  class="wb-chat"
                  data-slot="workbench-chat"
                  data-pane="secondary"
                  data-active={view.sideFocused}
                  ref={sidePane}
                  onFocusIn={() => setView("sideFocused", true)}
                  onPointerDown={() => setView("sideFocused", true)}
                  aria-label={language.t("workbench.rail.sideChat")}
                >
                  <Show when={view.direction === "down"}>
                    <div class="wb-panel-header">
                      <ChatTab
                        side
                        title={sessionTitle(view.sideContext?.session?.title) || language.t("workbench.rail.sideChat")}
                      />
                      <span class="wb-spacer" />
                      {panelActions(true)}
                    </div>
                  </Show>
                  <CommandScope.Provider value={() => !page() && view.sideFocused}>
                    <Suspense fallback={<ShellLoading />}>
                      <SideChat
                        server={side().server}
                        directory={side().directory}
                        model={side().model}
                        onContext={(context) => setView("sideContext", { ...context, session: context.session })}
                      />
                    </Suspense>
                  </CommandScope.Provider>
                </section>
              )}
            </Show>
          </div>
          <Show when={page()}>
            {(selected) => (
              <ServerSDKProvider server={connection}>
                <ServerSyncProvider server={connection}>
                  <AgentPages page={selected()} directory={directory()} openSettings={settings} />
                </ServerSyncProvider>
              </ServerSDKProvider>
            )}
          </Show>
        </main>
        <Show when={apps()}>
          <aside
            class="wb-apps-column"
            role={mobile ? "dialog" : undefined}
            aria-modal={mobile || undefined}
            aria-label={language.t("workbench.appsLabel")}
          >
            <ServerSDKProvider server={activeConnection}>
              <ServerSyncProvider server={activeConnection}>
                <SessionDock.Provider value={dock}>
                  <AgentContextRail
                    directory={activeDirectory()}
                    file={view.file}
                    compact={compactApps()}
                    sideOpen={!!view.split}
                    changes={selectedSide() || !session()?.summary?.files ? undefined : session()?.summary}
                    toggleCompact={mobile || narrowApps() ? undefined : () => setPrefs("compactApps", (v) => !v)}
                    onDetail={(open) => setView("detail", open ? "split" : undefined)}
                    newAgent={() => openSplit(workspaceWidth() < 720 ? "down" : "right")}
                    automatic={false}
                    close={closeApps}
                    clearFile={() => setView("file", undefined)}
                    pane={
                      selectedSide()
                        ? { sessionID: selectedSide()?.session?.id, draftID: selectedSide()?.draftID }
                        : undefined
                    }
                  />
                </SessionDock.Provider>
              </ServerSyncProvider>
            </ServerSDKProvider>
          </aside>
        </Show>
      </div>
      <ToastRegion v2={mobile ? true : "workbench"} />
      <UpdateNotice />
    </div>
  )
}
