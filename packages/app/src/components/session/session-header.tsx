import { AppIcon } from "@trapgaint-ai/ui/app-icon"
import { Button } from "@trapgaint-ai/ui/button"
import { DropdownMenu } from "@trapgaint-ai/ui/dropdown-menu"
import { Icon } from "@trapgaint-ai/ui/icon"
import { IconButton } from "@trapgaint-ai/ui/icon-button"
import { Keybind } from "@trapgaint-ai/ui/keybind"
import { Spinner } from "@trapgaint-ai/ui/spinner"
import { showToast } from "@/utils/toast"
import { Tooltip, TooltipKeybind } from "@trapgaint-ai/ui/tooltip"
import { getFilename } from "@trapgaint-ai/core/util/path"
import { createEffect, createMemo, createSignal, For, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { Portal } from "solid-js/web"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { usePlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useSettings } from "@/context/settings"
import { useSync } from "@/context/sync"
import { useTerminal } from "@/context/terminal"
import { focusTerminalById } from "@/pages/session/helpers"
import { useSessionLayout } from "@/pages/session/session-layout"
import { messageAgentColor } from "@/utils/agent"
import { decode64 } from "@/utils/base64"
import { fileManagerApp } from "@/utils/file-manager"
import { Persist, persisted } from "@/utils/persist"
import { StatusPopover, StatusPopoverV2 } from "../status-popover"
import { KeybindV2 } from "@trapgaint-ai/ui/v2/keybind-v2"
import { ProgressCircleV2 } from "@trapgaint-ai/ui/v2/progress-circle-v2"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"
import { reviewTooltipKeybind } from "../command-tooltip-keybind"
import { useTitlebarLeftMount, useTitlebarRightMount } from "../titlebar"
import { useBackgroundTasks } from "../background-tasks-panel"
import { useServerSync } from "@/context/server-sync"
import { useProviders } from "@/hooks/use-providers"
import { createCompactionLabels } from "./session-compaction-labels"
import { getCompactionUsage } from "./session-compaction-metrics"

const OPEN_APPS = [
  "vscode",
  "cursor",
  "zed",
  "textmate",
  "antigravity",
  "finder",
  "terminal",
  "iterm2",
  "ghostty",
  "warp",
  "xcode",
  "android-studio",
  "powershell",
  "sublime-text",
] as const

type OpenApp = (typeof OPEN_APPS)[number]
type OS = "macos" | "windows" | "linux" | "unknown"

const MAC_APPS = [
  {
    id: "vscode",
    label: "session.header.open.app.vscode",
    icon: "vscode",
    openWith: "Visual Studio Code",
  },
  { id: "cursor", label: "session.header.open.app.cursor", icon: "cursor", openWith: "Cursor" },
  { id: "zed", label: "session.header.open.app.zed", icon: "zed", openWith: "Zed" },
  { id: "textmate", label: "session.header.open.app.textmate", icon: "textmate", openWith: "TextMate" },
  {
    id: "antigravity",
    label: "session.header.open.app.antigravity",
    icon: "antigravity",
    openWith: "Antigravity",
  },
  { id: "terminal", label: "session.header.open.app.terminal", icon: "terminal", openWith: "Terminal" },
  { id: "iterm2", label: "session.header.open.app.iterm2", icon: "iterm2", openWith: "iTerm" },
  { id: "ghostty", label: "session.header.open.app.ghostty", icon: "ghostty", openWith: "Ghostty" },
  { id: "warp", label: "session.header.open.app.warp", icon: "warp", openWith: "Warp" },
  { id: "xcode", label: "session.header.open.app.xcode", icon: "xcode", openWith: "Xcode" },
  {
    id: "android-studio",
    label: "session.header.open.app.androidStudio",
    icon: "android-studio",
    openWith: "Android Studio",
  },
  {
    id: "sublime-text",
    label: "session.header.open.app.sublimeText",
    icon: "sublime-text",
    openWith: "Sublime Text",
  },
] as const

const WINDOWS_APPS = [
  { id: "vscode", label: "session.header.open.app.vscode", icon: "vscode", openWith: "code" },
  { id: "cursor", label: "session.header.open.app.cursor", icon: "cursor", openWith: "cursor" },
  { id: "zed", label: "session.header.open.app.zed", icon: "zed", openWith: "zed" },
  {
    id: "powershell",
    label: "session.header.open.app.powershell",
    icon: "powershell",
    openWith: "powershell",
  },
  {
    id: "sublime-text",
    label: "session.header.open.app.sublimeText",
    icon: "sublime-text",
    openWith: "Sublime Text",
  },
] as const

const LINUX_APPS = [
  { id: "vscode", label: "session.header.open.app.vscode", icon: "vscode", openWith: "code" },
  { id: "cursor", label: "session.header.open.app.cursor", icon: "cursor", openWith: "cursor" },
  { id: "zed", label: "session.header.open.app.zed", icon: "zed", openWith: "zed" },
  {
    id: "sublime-text",
    label: "session.header.open.app.sublimeText",
    icon: "sublime-text",
    openWith: "Sublime Text",
  },
] as const

const detectOS = (platform: ReturnType<typeof usePlatform>): OS => {
  if (platform.platform === "desktop" && platform.os) return platform.os === "android" ? "unknown" : platform.os
  if (typeof navigator !== "object") return "unknown"
  const value = navigator.platform || navigator.userAgent
  // Android reports "Linux" in its user agent, so it has to be ruled out first or a phone
  // gets offered desktop editors it cannot launch.
  if (/Android/i.test(value)) return "unknown"
  if (/Mac/i.test(value)) return "macos"
  if (/Win/i.test(value)) return "windows"
  if (/Linux/i.test(value)) return "linux"
  return "unknown"
}

const showRequestError = (language: ReturnType<typeof useLanguage>, err: unknown) => {
  showToast({
    variant: "error",
    title: language.t("common.requestFailed"),
    description: err instanceof Error ? err.message : String(err),
  })
}

export function SessionHeader() {
  const layout = useLayout()
  const command = useCommand()
  const server = useServer()
  const platform = usePlatform()
  const language = useLanguage()
  const settings = useSettings()
  const sync = useSync()
  const terminal = useTerminal()
  const { params, view } = useSessionLayout()

  const projectDirectory = createMemo(() => decode64(params.dir) ?? "")
  const project = createMemo(() => {
    const directory = projectDirectory()
    if (!directory) return
    return layout.projects.list().find((p) => p.worktree === directory || p.sandboxes?.includes(directory))
  })
  const name = createMemo(() => {
    const current = project()
    if (current) return current.name || getFilename(current.worktree)
    return getFilename(projectDirectory())
  })
  const hotkey = createMemo(() => command.keybind("file.open"))
  const os = createMemo(() => detectOS(platform))
  const isV2 = settings.general.newLayoutDesigns
  const search = settings.visibility.search
  const status = settings.visibility.status

  const [exists, setExists] = createStore<Partial<Record<OpenApp, boolean>>>({
    finder: true,
  })

  const apps = createMemo(() => {
    if (os() === "macos") return MAC_APPS
    if (os() === "windows") return WINDOWS_APPS
    return LINUX_APPS
  })

  const fileManager = createMemo(() => fileManagerApp(os()))

  createEffect(() => {
    if (platform.platform !== "desktop") return
    if (!platform.checkAppExists) return

    const list = apps()

    setExists(Object.fromEntries(list.map((app) => [app.id, undefined])) as Partial<Record<OpenApp, boolean>>)

    void Promise.all(
      list.map((app) =>
        Promise.resolve(platform.checkAppExists?.(app.openWith))
          .then((value) => Boolean(value))
          .catch(() => false)
          .then((ok) => [app.id, ok] as const),
      ),
    ).then((entries) => {
      setExists(Object.fromEntries(entries) as Partial<Record<OpenApp, boolean>>)
    })
  })

  const options = createMemo(() => {
    return [
      { id: "finder", label: language.t(fileManager().label), icon: fileManager().icon },
      ...apps()
        .filter((app) => exists[app.id])
        .map((app) => ({ ...app, label: language.t(app.label) })),
    ] as const
  })

  const toggleTerminal = () => {
    const next = !view().terminal.opened()
    view().terminal.toggle()
    if (!next) return

    const id = terminal.active()
    if (!id) return
    focusTerminalById(id)
  }

  const bgTasks = useBackgroundTasks()

  const [prefs, setPrefs] = persisted(Persist.global("open.app"), createStore({ app: "finder" as OpenApp }))
  const [menu, setMenu] = createStore({ open: false })
  const [openRequest, setOpenRequest] = createStore({
    app: undefined as OpenApp | undefined,
  })

  const canOpen = createMemo(() => platform.platform === "desktop" && !!platform.openPath && server.isLocal())
  const current = createMemo(
    () =>
      options().find((o) => o.id === prefs.app) ??
      options()[0] ??
      ({ id: "finder", label: fileManager().label, icon: fileManager().icon } as const),
  )
  const opening = createMemo(() => openRequest.app !== undefined)
  const tint = createMemo(() =>
    messageAgentColor(params.id ? sync().data.message[params.id] : undefined, sync().data.agent),
  )
  const v2ActionsState = createMemo<SessionHeaderV2ActionsState>(() => ({
    statusVisible: status(),
    statusLabel: language.t("status.popover.trigger"),
    reviewLabel: language.t("command.review.toggle"),
    reviewKeybind: reviewTooltipKeybind(command),
    // The rail is four icons wide on every screen. These two used to drop out below
    // 768px, which left a phone holding the terminal and the placeholder — two icons,
    // one of them inert — and no way to reach the changes panel or the preview at all.
    // Nothing behind them is desktop-only: pages/session.tsx renders all three windows
    // off the plain `…Open()` memos with no width in them, and session-window.css
    // already has the narrow case, where the card stops floating over the transcript
    // and stacks under it instead.
    reviewVisible: true,
    reviewOpened: view().reviewPanel.opened(),
    onReviewToggle: () => view().reviewPanel.toggle(),
    previewLabel: language.t("session.tab.preview"),
    previewVisible: true,
    previewOpened: view().preview.opened(),
    onPreviewToggle: () => view().preview.toggle(),
    // Only count windows that actually render, or the rail hides with nothing on
    // screen to bring it back. Three of them do now; the remaining icon still has
    // no window, so it can't be counted.
    rightPanelOpen:
      view().terminal.opened() || view().reviewPanel.opened() || view().preview.opened() || bgTasks.opened(),
  }))

  const selectApp = (app: OpenApp) => {
    if (!options().some((item) => item.id === app)) return
    setPrefs("app", app)
  }

  const openDir = (app: OpenApp) => {
    if (opening() || !canOpen() || !platform.openPath) return
    const directory = projectDirectory()
    if (!directory) return

    const item = options().find((o) => o.id === app)
    const openWith = item && "openWith" in item ? item.openWith : undefined
    setOpenRequest("app", app)
    platform
      .openPath(directory, openWith)
      .catch((err: unknown) => showRequestError(language, err))
      .finally(() => {
        setOpenRequest("app", undefined)
      })
  }

  const copyPath = () => {
    const directory = projectDirectory()
    if (!directory) return
    navigator.clipboard
      .writeText(directory)
      .then(() => {
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("session.share.copy.copied"),
          description: directory,
        })
      })
      .catch((err: unknown) => showRequestError(language, err))
  }

  const [centerMount, setCenterMount] = createSignal<HTMLElement | null>(null)
  const rightMount = useTitlebarRightMount()
  const leftMount = useTitlebarLeftMount()
  onMount(() => {
    setCenterMount(document.getElementById("trapgaint-titlebar-center"))
  })

  /* How close the open session is to being summarised by the runtime, drawn at the first
     position after the sidebar. The same reading the sidebar rows carry, on the session being
     read — the sidebar answers "which of these is nearly full", this answers "how full is the
     one I am in", and losing the second to a scrolled-away header is what put it here.

     `sync()` is the session-scoped store, so the messages are the open session's own. The
     catalogue is resolved per directory (see hooks/use-providers.ts) and the compaction block
     comes off the server config, which only `useServerSync` carries. */
  const serverSync = useServerSync()
  const providers = useProviders(() => projectDirectory())
  const compaction = createMemo(() =>
    getCompactionUsage({
      messages: params.id ? sync().data.message[params.id] : undefined,
      providers: providers.all(),
      compaction: serverSync().data.config.compaction,
    }),
  )
  const compactionLabels = createCompactionLabels(language)

  return (
    <>
      <Show when={search() && centerMount()} keyed>
        {(mount) => (
          <Portal mount={mount}>
            <Button
              type="button"
              variant="ghost"
              size="small"
              class="hidden md:flex w-[240px] max-w-full min-w-0 items-center gap-2 justify-between rounded-md border border-border-weak-base bg-surface-panel shadow-none cursor-default"
              onClick={() => command.trigger("file.open")}
              aria-label={language.t("session.header.searchFiles")}
            >
              <div class="flex min-w-0 flex-1 items-center overflow-visible">
                <span class="flex-1 min-w-0 text-12-regular text-text-weak truncate text-left">
                  {language.t("session.header.search.placeholder", {
                    project: name(),
                  })}
                </span>
              </div>

              <Show when={hotkey()} keyed>
                {(keybind) => (
                  <Keybind class="shrink-0 !border-0 !bg-transparent !shadow-none px-0 text-text-weaker">
                    {keybind}
                  </Keybind>
                )}
              </Show>
            </Button>
          </Portal>
        )}
      </Show>
      <Show when={isV2() && leftMount()} keyed>
        {(mount) => (
          <Portal mount={mount}>
            <Show when={compaction()}>
              {(reading) => {
                const labels = createMemo(() => compactionLabels(reading()))
                return (
                  <TooltipV2
                    value={
                      /* TooltipV2 lays its content out as a row, so two lines need the column
                         put back explicitly. The second line names the budget the percentage
                         divides by, and says when that window was borrowed from the catalogue
                         rather than published by this provider — see session-compaction-labels.ts. */
                      <div class="flex flex-col">
                        <span class="text-v2-text-text-base">{labels().used}</span>
                        <span class="text-v2-text-text-muted">{labels().budget}</span>
                      </div>
                    }
                    placement="bottom-start"
                  >
                    <span
                      class="flex size-6 shrink-0 items-center justify-center"
                      aria-label={`${labels().used} ${labels().budget}`}
                    >
                      <ProgressCircleV2 percentage={reading().percent} />
                    </span>
                  </TooltipV2>
                )
              }}
            </Show>
          </Portal>
        )}
      </Show>
      <Show when={rightMount()} keyed>
        {(mount) => (
          <Portal mount={mount}>
            <Show
              when={isV2}
              fallback={
                <div class="flex items-center gap-2">
                  <Show when={projectDirectory()}>
                    <div class="hidden xl:flex items-center">
                      <Show
                        when={canOpen()}
                        fallback={
                          <div class="flex h-[24px] box-border items-center rounded-md border border-border-weak-base bg-surface-panel overflow-hidden">
                            <Button
                              variant="ghost"
                              class="rounded-none h-full py-0 pr-3 pl-0.5 gap-1.5 border-none shadow-none"
                              onClick={copyPath}
                              aria-label={language.t("session.header.open.copyPath")}
                            >
                              <Icon name="copy" size="small" class="text-icon-base" />
                              <span class="text-12-regular text-text-strong">
                                {language.t("session.header.open.copyPath")}
                              </span>
                            </Button>
                          </div>
                        }
                      >
                        <div class="flex items-center text-[var(--v2-text-text-base)]">
                          <div class="flex h-[24px] box-border items-center rounded-md border border-border-weak-base bg-surface-panel overflow-hidden">
                            <Button
                              variant="ghost"
                              class="rounded-none h-full px-0.5 border-none shadow-none disabled:!cursor-default"
                              classList={{
                                "bg-surface-raised-base-active": opening(),
                              }}
                              onClick={() => openDir(current().id)}
                              disabled={opening()}
                              aria-label={language.t("session.header.open.ariaLabel", { app: current().label })}
                            >
                              <div class="flex size-5 shrink-0 items-center justify-center [&_[data-component=app-icon]]:size-5">
                                <Show when={opening()} fallback={<AppIcon id={current().icon} />}>
                                  <Spinner class="size-3.5" style={{ color: tint() ?? "var(--icon-base)" }} />
                                </Show>
                              </div>
                            </Button>
                            <DropdownMenu
                              gutter={4}
                              placement="bottom-end"
                              open={menu.open}
                              onOpenChange={(open) => setMenu("open", open)}
                            >
                              <DropdownMenu.Trigger
                                as={IconButton}
                                icon="chevron-down"
                                variant="ghost"
                                disabled={opening()}
                                class="rounded-none h-full w-[20px] p-0 border-none shadow-none data-[expanded]:bg-surface-raised-base-active disabled:!cursor-default"
                                classList={{
                                  "bg-surface-raised-base-active": opening(),
                                }}
                                aria-label={language.t("session.header.open.menu")}
                              />
                              <DropdownMenu.Portal>
                                <DropdownMenu.Content class="[&_[data-slot=dropdown-menu-item]]:pl-1 [&_[data-slot=dropdown-menu-radio-item]]:pl-1 [&_[data-slot=dropdown-menu-radio-item]+[data-slot=dropdown-menu-radio-item]]:mt-1">
                                  <DropdownMenu.Group>
                                    <DropdownMenu.GroupLabel class="!px-1 !py-1">
                                      {language.t("session.header.openIn")}
                                    </DropdownMenu.GroupLabel>
                                    <DropdownMenu.RadioGroup
                                      class="mt-1"
                                      value={current().id}
                                      onChange={(value) => {
                                        if (!OPEN_APPS.includes(value as OpenApp)) return
                                        selectApp(value as OpenApp)
                                      }}
                                    >
                                      <For each={options()}>
                                        {(o) => (
                                          <DropdownMenu.RadioItem
                                            value={o.id}
                                            disabled={opening()}
                                            onSelect={() => {
                                              setMenu("open", false)
                                              openDir(o.id)
                                            }}
                                          >
                                            <div class="flex size-5 shrink-0 items-center justify-center [&_[data-component=app-icon]]:size-5">
                                              <AppIcon id={o.icon} />
                                            </div>
                                            <DropdownMenu.ItemLabel>{o.label}</DropdownMenu.ItemLabel>
                                            <DropdownMenu.ItemIndicator>
                                              <Icon name="check-small" size="small" class="text-icon-weak" />
                                            </DropdownMenu.ItemIndicator>
                                          </DropdownMenu.RadioItem>
                                        )}
                                      </For>
                                    </DropdownMenu.RadioGroup>
                                  </DropdownMenu.Group>
                                  <DropdownMenu.Separator />
                                  <DropdownMenu.Item
                                    onSelect={() => {
                                      setMenu("open", false)
                                      copyPath()
                                    }}
                                  >
                                    <div class="flex size-5 shrink-0 items-center justify-center">
                                      <Icon name="copy" size="small" class="text-icon-weak" />
                                    </div>
                                    <DropdownMenu.ItemLabel>
                                      {language.t("session.header.open.copyPath")}
                                    </DropdownMenu.ItemLabel>
                                  </DropdownMenu.Item>
                                </DropdownMenu.Content>
                              </DropdownMenu.Portal>
                            </DropdownMenu>
                          </div>
                        </div>
                      </Show>
                    </div>
                  </Show>
                  <div class="flex items-center gap-1">
                    <Show when={status()}>
                      <Tooltip placement="bottom" value={language.t("status.popover.trigger")}>
                        <StatusPopover />
                      </Tooltip>
                    </Show>
                    <TooltipKeybind
                      title={language.t("command.terminal.toggle")}
                      keybind={command.keybind("terminal.toggle")}
                    >
                      <Button
                        variant="ghost"
                        class="group/terminal-toggle titlebar-icon w-8 h-6 p-0 box-border shrink-0"
                        onClick={toggleTerminal}
                        aria-label={language.t("command.terminal.toggle")}
                        aria-expanded={view().terminal.opened()}
                        aria-controls="terminal-panel"
                      >
                        <Icon size="small" name={view().terminal.opened() ? "terminal-active" : "terminal"} />
                      </Button>
                    </TooltipKeybind>

                    <div class="hidden md:flex items-center gap-1 shrink-0">
                      <TooltipKeybind
                        title={language.t("command.review.toggle")}
                        keybind={command.keybind("review.toggle")}
                      >
                        <Button
                          variant="ghost"
                          class="group/review-toggle titlebar-icon w-8 h-6 p-0 box-border"
                          onClick={() => view().reviewPanel.toggle()}
                          aria-label={language.t("command.review.toggle")}
                          aria-expanded={view().reviewPanel.opened()}
                          aria-controls="review-panel"
                        >
                          <Icon size="small" name={view().reviewPanel.opened() ? "review-active" : "review"} />
                        </Button>
                      </TooltipKeybind>

                      <TooltipKeybind
                        title={language.t("command.fileTree.toggle")}
                        keybind={command.keybind("fileTree.toggle")}
                      >
                        <Button
                          variant="ghost"
                          class="titlebar-icon w-8 h-6 p-0 box-border"
                          onClick={() => layout.fileTree.toggle()}
                          aria-label={language.t("command.fileTree.toggle")}
                          aria-expanded={layout.fileTree.opened()}
                          aria-controls="file-tree-panel"
                        >
                          <div class="relative flex items-center justify-center size-4">
                            <Icon
                              size="small"
                              name={layout.fileTree.opened() ? "file-tree-active" : "file-tree"}
                              classList={{
                                "text-icon-strong": layout.fileTree.opened(),
                                "text-icon-weak": !layout.fileTree.opened(),
                              }}
                            />
                          </div>
                        </Button>
                      </TooltipKeybind>

                      <Tooltip placement="bottom" value="Background tasks">
                        <Button
                          variant="ghost"
                          class="titlebar-icon w-8 h-6 p-0 box-border"
                          onClick={() => bgTasks.toggle()}
                          aria-label="Background tasks"
                          aria-expanded={bgTasks.opened()}
                        >
                          <div class="relative flex items-center justify-center size-4">
                            <Icon
                              size="small"
                              name="task"
                              classList={{
                                "text-icon-strong": bgTasks.opened(),
                                "text-icon-weak": !bgTasks.opened(),
                              }}
                            />
                          </div>
                        </Button>
                      </Tooltip>
                    </div>
                  </div>
                </div>
              }
            >
              <SessionHeaderV2Actions state={v2ActionsState()} />
            </Show>
          </Portal>
        )}
      </Show>
    </>
  )
}

type SessionHeaderV2ActionsState = {
  statusVisible: boolean
  statusLabel: string
  reviewLabel: string
  reviewKeybind: string[]
  reviewVisible: boolean
  reviewOpened: boolean
  onReviewToggle: () => void
  previewLabel: string
  previewVisible: boolean
  previewOpened: boolean
  onPreviewToggle: () => void
  /** The rail hides itself while one of its windows is open. */
  rightPanelOpen: boolean
}

function SessionHeaderV2Actions(props: { state: SessionHeaderV2ActionsState }) {
  const language = useLanguage()
  const command = useCommand()
  const bgTasks = useBackgroundTasks()

  return (
    <div class="flex items-center gap-4">
      <Show when={props.state.statusVisible}>
        <Tooltip placement="bottom" value={props.state.statusLabel}>
          <StatusPopoverV2 />
        </Tooltip>
      </Show>

      {/* The rail: one icon per right-hand window. While a window is open the rail
          steps aside — the window's own head carries the close button — and it comes
          back when the last one closes. The preview, the changes panel, background tasks, and the terminal
          are wired.

          Each button is a little wider than the pointer's 32px below md, because these
          four stand shoulder to shoulder and on a phone a miss lands on the neighbour;
          the 36px titlebar is what keeps the height where it is. `active:` is there for
          the same reason it is on the drawer's controls (pages/layout/new-sidebar.tsx):
          a touchscreen never fires `hover:`, so without it a press draws nothing at all
          and the window it opens is the first sign the tap landed.

          The hover and press colours are theme tokens rather than `bg-white/10` and the
          radius is spelled out, because this app resets Tailwind's theme wholesale
          (`--*: initial`, packages/ui/src/styles/tailwind/index.css): `--color-white`
          and `--radius` go with it, so both of those utilities compiled to nothing at
          all and these buttons have had neither a corner nor a hover state on any
          platform. The tokens are the pair the window heads already use. */}
      <Show when={!props.state.rightPanelOpen}>
        <div class="flex items-center">
          <Show when={props.state.previewVisible}>
            <TooltipV2 placement="bottom" value={props.state.previewLabel}>
              <button
                type="button"
                aria-label={props.state.previewLabel}
                aria-expanded={props.state.previewOpened}
                onClick={() => props.state.onPreviewToggle()}
                class="titlebar-icon flex items-center justify-center w-9 md:w-8 h-8 rounded-[6px] hover:bg-[var(--v2-overlay-simple-overlay-hover)] active:bg-[var(--v2-overlay-simple-overlay-pressed)] transition-colors mx-0.5"
              >
                <svg xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" width="20" height="20" viewBox="0 0 24 24">
                  <linearGradient
                    id="jJBHCcwcdtZPDBXTg14Rqa_rurz8swHT5D1_gr1"
                    x1="3.514"
                    x2="12.294"
                    y1="13.481"
                    y2="22.262"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                    <stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop>
                  </linearGradient>
                  <path
                    fill="url(#jJBHCcwcdtZPDBXTg14Rqa_rurz8swHT5D1_gr1)"
                    d="M13.271,16.023c-1.103,0.191-2.48,0.632-3.488,1.64c-0.584,0.584-0.975,1.292-1.24,1.999 c-0.297-0.96-0.781-1.963-1.58-2.762c-1.152-1.152-2.726-1.656-3.987-1.874c-1.143-0.199-2.149,0.807-1.951,1.951 c0.219,1.26,0.723,2.834,1.875,3.986c1.188,1.188,2.821,1.684,4.1,1.891V24h2v-1.034c1.149-0.096,3.045-0.455,4.338-1.748 c1.007-1.008,1.449-2.386,1.641-3.487C15.152,16.73,14.272,15.85,13.271,16.023z"
                  ></path>
                  <linearGradient
                    id="jJBHCcwcdtZPDBXTg14Rqb_rurz8swHT5D1_gr2"
                    x1="3.514"
                    x2="12.294"
                    y1="13.481"
                    y2="22.262"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                    <stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop>
                    <stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop>
                  </linearGradient>
                  <path
                    fill="url(#jJBHCcwcdtZPDBXTg14Rqb_rurz8swHT5D1_gr2)"
                    d="M2.685,15.501L2.685,15.501 c0.067,0,0.136,0.006,0.206,0.018c1.094,0.189,2.627,0.643,3.719,1.735c0.64,0.64,1.13,1.5,1.456,2.557l0.432,1.398l0.514-1.37 c0.277-0.739,0.656-1.352,1.125-1.822c0.943-0.943,2.271-1.337,3.22-1.501c0.057-0.01,0.113-0.015,0.168-0.015 c0.285,0,0.557,0.129,0.746,0.353c0.189,0.224,0.266,0.505,0.216,0.791c-0.165,0.948-0.56,2.277-1.502,3.219 c-1.203,1.203-3.039,1.521-4.026,1.603L8.5,22.506v0.46V23.5h-1v-0.646v-0.426l-0.42-0.068c-1.13-0.183-2.711-0.636-3.826-1.751 c-1.09-1.09-1.546-2.624-1.736-3.718c-0.06-0.348,0.033-0.69,0.263-0.963C2.009,15.657,2.339,15.501,2.685,15.501 M2.685,15.001 c-1.016,0-1.841,0.93-1.66,1.976c0.219,1.26,0.723,2.834,1.875,3.986c1.188,1.188,2.821,1.684,4.1,1.891V24h2v-1.034 c1.149-0.096,3.045-0.455,4.338-1.748c1.007-1.008,1.449-2.386,1.641-3.487c0.158-0.916-0.564-1.73-1.455-1.73 c-0.083,0-0.168,0.007-0.253,0.022c-1.103,0.191-2.48,0.632-3.488,1.64c-0.584,0.584-0.975,1.292-1.24,1.999 c-0.297-0.96-0.781-1.963-1.58-2.762c-1.152-1.152-2.726-1.656-3.987-1.874C2.878,15.009,2.781,15.001,2.685,15.001L2.685,15.001z"
                  ></path>
                  <g>
                    <linearGradient
                      id="jJBHCcwcdtZPDBXTg14Rqc_rurz8swHT5D1_gr3"
                      x1="11.473"
                      x2="18.178"
                      y1="2.46"
                      y2="9.165"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                      <stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop>
                    </linearGradient>
                    <path
                      fill="url(#jJBHCcwcdtZPDBXTg14Rqc_rurz8swHT5D1_gr3)"
                      d="M12,6c0-1.654,1.346-3,3-3s3,1.346,3,3 c0,0.015-0.004,0.029-0.004,0.044c0.149,0.086,0.292,0.184,0.419,0.312l1.286,1.286C19.882,7.125,20,6.578,20,6 c0-2.757-2.243-5-5-5s-5,2.243-5,5c0,1.618,0.786,3.045,1.982,3.959l1.427-1.427C12.565,8.001,12,7.068,12,6z"
                    ></path>
                  </g>
                  <g>
                    <linearGradient
                      id="jJBHCcwcdtZPDBXTg14Rqd_rurz8swHT5D1_gr4"
                      x1="10.314"
                      x2="19.319"
                      y1="3.618"
                      y2="12.623"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                      <stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop>
                    </linearGradient>
                    <path
                      fill="url(#jJBHCcwcdtZPDBXTg14Rqd_rurz8swHT5D1_gr4)"
                      d="M20.586,8.527l-0.885-0.885 C19.882,7.125,20,6.578,20,6c0-2.757-2.243-5-5-5s-5,2.243-5,5c0,1.618,0.786,3.045,1.982,3.959L13.997,12h-2.009 c-0.609,0-1.103,0.494-1.103,1.103c0,0.548,0.403,1.014,0.946,1.092l4.177,0.603c0.624,0.09,1.254-0.119,1.7-0.565l2.877-2.877 C21.367,10.575,21.367,9.308,20.586,8.527z M17.996,6.044c-0.765-0.441-1.756-0.343-2.41,0.312l-2.177,2.177 C12.565,8.001,12,7.068,12,6c0-1.654,1.346-3,3-3s3,1.346,3,3C18,6.015,17.996,6.029,17.996,6.044z"
                    ></path>
                    <linearGradient
                      id="jJBHCcwcdtZPDBXTg14Rqe_rurz8swHT5D1_gr5"
                      x1="10.314"
                      x2="19.319"
                      y1="3.618"
                      y2="12.623"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                      <stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop>
                      <stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop>
                    </linearGradient>
                    <path
                      fill="url(#jJBHCcwcdtZPDBXTg14Rqe_rurz8swHT5D1_gr5)"
                      d="M15,1.5c2.481,0,4.5,2.019,4.5,4.5 c0,0.473-0.089,0.956-0.271,1.476l-0.104,0.297l0.222,0.222l0.885,0.885c0.585,0.585,0.585,1.536,0,2.121l-2.877,2.877 c-0.283,0.283-0.66,0.439-1.061,0.439c-0.071,0-0.143-0.005-0.214-0.015L11.903,13.7c-0.295-0.043-0.517-0.299-0.517-0.597 c0-0.333,0.271-0.603,0.603-0.603h2.009h1.197l-0.841-0.851l-2.015-2.041l-0.024-0.025l-0.028-0.021 C11.151,8.695,10.5,7.397,10.5,6C10.5,3.519,12.519,1.5,15,1.5 M13.48,9.169l0.282-0.282l2.177-2.177 c0.28-0.28,0.653-0.434,1.05-0.434c0.265,0,0.527,0.07,0.756,0.203l0.733,0.469l0.014-0.849L18.5,6.037V6c0-1.93-1.57-3.5-3.5-3.5 S11.5,4.07,11.5,6c0,1.203,0.614,2.308,1.642,2.956L13.48,9.169 M15,1c-2.757,0-5,2.243-5,5c0,1.618,0.786,3.045,1.982,3.959 L13.997,12h-2.009c-0.609,0-1.103,0.494-1.103,1.103c0,0.548,0.403,1.014,0.946,1.092l4.177,0.603 c0.095,0.014,0.191,0.021,0.286,0.021c0.527,0,1.036-0.208,1.414-0.586l2.877-2.877c0.781-0.781,0.781-2.047,0-2.828l-0.885-0.885 C19.882,7.125,20,6.578,20,6C20,3.243,17.757,1,15,1L15,1z M13.409,8.533C12.565,8.001,12,7.068,12,6c0-1.654,1.346-3,3-3 s3,1.346,3,3c0,0.015-0.004,0.029-0.004,0.044c-0.311-0.179-0.659-0.269-1.006-0.269c-0.508,0-1.015,0.193-1.404,0.581 L13.409,8.533L13.409,8.533z"
                    ></path>
                  </g>
                </svg>
              </button>
            </TooltipV2>
          </Show>
          <TooltipV2 placement="bottom" value="Background tasks">
            <button
              type="button"
              aria-label="Background tasks"
              aria-expanded={bgTasks.opened()}
              onClick={() => bgTasks.toggle()}
              class="titlebar-icon flex items-center justify-center w-9 md:w-8 h-8 rounded-[6px] hover:bg-[var(--v2-overlay-simple-overlay-hover)] active:bg-[var(--v2-overlay-simple-overlay-pressed)] transition-colors mx-0.5"
              classList={{
                "bg-[var(--v2-overlay-simple-overlay-pressed)]": bgTasks.opened(),
              }}
            >
              <svg xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" width="20" height="20" viewBox="0 0 24 24">
                <linearGradient
                  id="Qm2_n1tl8s6UQWGc_CSnRa_MC4pt1iFw8Aw_gr1"
                  x1="4.793"
                  x2="19.207"
                  y1="5.793"
                  y2="20.207"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                  <stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop>
                </linearGradient>
                <path
                  fill="url(#Qm2_n1tl8s6UQWGc_CSnRa_MC4pt1iFw8Aw_gr1)"
                  d="M21,13h-2c0-0.921-0.113-1.806-0.314-2.641l1.556-0.389c0.536-0.134,0.862-0.677,0.728-1.212 c-0.134-0.537-0.678-0.862-1.212-0.728l-1.725,0.431C17.794,7.94,17.52,7.448,17.207,7c-0.529-0.758-1.159-1.392-1.858-1.886 l0.599-1.797c0.175-0.524-0.108-1.091-0.632-1.265c-0.527-0.176-1.091,0.108-1.265,0.632l-0.513,1.538C13.044,4.078,12.529,4,12,4 s-1.044,0.078-1.539,0.222L9.948,2.684C9.773,2.16,9.212,1.876,8.684,2.052C8.16,2.226,7.877,2.792,8.052,3.316l0.599,1.797 C7.952,5.608,7.322,6.242,6.793,7C6.48,7.448,6.206,7.94,5.967,8.461L4.242,8.03C3.707,7.895,3.163,8.221,3.03,8.758 C2.896,9.293,3.222,9.836,3.758,9.97l1.556,0.389C5.113,11.194,5,12.079,5,13H3c-0.553,0-1,0.447-1,1s0.447,1,1,1h2.179l0,0 c0.172,0.973,0.468,1.884,0.863,2.709L4.758,18.03c-0.536,0.134-0.862,0.677-0.728,1.212c0.133,0.536,0.677,0.862,1.212,0.728 l1.917-0.479l0,0C8.416,21.042,10.12,22,12,22s3.584-0.958,4.841-2.509l1.917,0.479C18.839,19.99,18.921,20,19.001,20 c0.448,0,0.855-0.303,0.969-0.758c0.135-0.535-0.191-1.078-0.728-1.212l-1.285-0.321c0.396-0.825,0.691-1.736,0.863-2.709l0,0H21 c0.553,0,1-0.447,1-1S21.553,13,21,13z"
                ></path>
                <linearGradient
                  id="Qm2_n1tl8s6UQWGc_CSnRb_MC4pt1iFw8Aw_gr2"
                  x1="4.793"
                  x2="19.207"
                  y1="5.793"
                  y2="20.207"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                  <stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop>
                  <stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop>
                </linearGradient>
                <path
                  fill="url(#Qm2_n1tl8s6UQWGc_CSnRb_MC4pt1iFw8Aw_gr2)"
                  d="M14.998,2.5c0.054,0,0.108,0.009,0.161,0.026c0.126,0.042,0.228,0.13,0.288,0.25 c0.06,0.12,0.07,0.255,0.027,0.383l-0.599,1.797l-0.117,0.352l0.303,0.214c0.662,0.469,1.247,1.062,1.736,1.764 c0.285,0.408,0.547,0.873,0.781,1.384l0.173,0.377l0.403-0.101l1.726-0.431c0.04-0.01,0.081-0.015,0.122-0.015 c0.229,0,0.427,0.156,0.483,0.38c0.032,0.129,0.013,0.262-0.056,0.377c-0.069,0.115-0.178,0.196-0.308,0.228l-1.556,0.389 l-0.481,0.12l0.116,0.482c0.199,0.827,0.3,1.676,0.3,2.524v0.5H19h2c0.276,0,0.5,0.224,0.5,0.5s-0.224,0.5-0.5,0.5h-2.179h-0.419 l-0.073,0.413c-0.161,0.909-0.437,1.777-0.822,2.58l-0.265,0.552l0.594,0.149l1.285,0.321c0.13,0.032,0.239,0.113,0.308,0.228 c0.068,0.114,0.088,0.248,0.055,0.378c-0.055,0.223-0.254,0.379-0.484,0.379c-0.041,0-0.081-0.005-0.122-0.015l-1.917-0.479 l-0.309-0.077l-0.201,0.247C15.238,20.675,13.656,21.5,12,21.5s-3.238-0.825-4.453-2.324l-0.201-0.247l-0.309,0.077L5.12,19.485 C5.08,19.495,5.039,19.5,4.998,19.5c-0.229,0-0.427-0.156-0.483-0.38c-0.032-0.129-0.013-0.262,0.056-0.377 c0.069-0.115,0.178-0.196,0.308-0.228l1.285-0.321l0.594-0.149l-0.265-0.552c-0.385-0.803-0.661-1.671-0.822-2.58L5.599,14.5H5.179 H3c-0.276,0-0.5-0.224-0.5-0.5s0.224-0.5,0.5-0.5h2h0.5V13c0-0.848,0.101-1.698,0.3-2.524l0.116-0.482l-0.481-0.12L3.879,9.485 C3.749,9.452,3.64,9.371,3.571,9.256C3.503,9.142,3.483,9.009,3.516,8.878C3.571,8.655,3.769,8.5,3.997,8.5 c0.041,0,0.082,0.005,0.124,0.016l1.725,0.431l0.403,0.101L6.422,8.67c0.234-0.51,0.497-0.976,0.781-1.384 C7.693,6.584,8.277,5.99,8.94,5.522l0.303-0.214L9.125,4.955L8.526,3.158C8.484,3.031,8.493,2.895,8.553,2.776 c0.06-0.119,0.162-0.208,0.288-0.25C8.894,2.509,8.948,2.5,9.002,2.5c0.214,0,0.403,0.138,0.472,0.342L9.987,4.38l0.152,0.456 L10.6,4.702C11.062,4.568,11.533,4.5,12,4.5s0.938,0.068,1.4,0.202l0.462,0.134l0.152-0.456l0.513-1.539 C14.594,2.637,14.784,2.5,14.998,2.5 M14.998,2c-0.419,0-0.807,0.266-0.946,0.684l-0.513,1.538C13.044,4.078,12.529,4,12,4 s-1.044,0.078-1.539,0.222L9.948,2.684C9.809,2.265,9.422,2,9.002,2C8.897,2,8.79,2.016,8.684,2.052 C8.16,2.226,7.877,2.792,8.052,3.316l0.599,1.797C7.952,5.608,7.322,6.242,6.793,7C6.48,7.448,6.206,7.94,5.967,8.461L4.242,8.03 C4.16,8.01,4.078,8,3.997,8C3.55,8,3.143,8.303,3.03,8.758C2.896,9.293,3.222,9.836,3.758,9.97l1.556,0.389 C5.113,11.194,5,12.079,5,13H3c-0.553,0-1,0.447-1,1s0.447,1,1,1h2.179c0.172,0.973,0.468,1.884,0.863,2.709L4.758,18.03 c-0.536,0.134-0.862,0.677-0.728,1.212C4.143,19.697,4.551,20,4.998,20c0.081,0,0.162-0.01,0.244-0.03l1.917-0.479 C8.416,21.042,10.12,22,12,22s3.584-0.958,4.841-2.509l1.917,0.479C18.839,19.99,18.921,20,19.001,20 c0.448,0,0.855-0.303,0.969-0.758c0.135-0.535-0.191-1.078-0.728-1.212l-1.285-0.321c0.396-0.825,0.691-1.736,0.863-2.709H21 c0.553,0,1-0.447,1-1s-0.447-1-1-1h-2c0-0.921-0.113-1.806-0.314-2.641l1.556-0.389c0.536-0.134,0.862-0.677,0.728-1.212 C20.856,8.303,20.449,8,20.002,8c-0.081,0-0.162,0.01-0.244,0.03l-1.725,0.431C17.794,7.94,17.52,7.448,17.207,7 c-0.529-0.758-1.159-1.392-1.858-1.886l0.599-1.797c0.175-0.524-0.108-1.091-0.632-1.265C15.211,2.016,15.103,2,14.998,2L14.998,2z"
                ></path>
                <linearGradient
                  id="Qm2_n1tl8s6UQWGc_CSnRc_MC4pt1iFw8Aw_gr3"
                  x1="8.595"
                  x2="15.405"
                  y1="1.991"
                  y2="8.802"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0" stop-color="currentColor" stop-opacity=".7"></stop>
                  <stop offset=".519" stop-color="currentColor" stop-opacity=".45"></stop>
                  <stop offset="1" stop-color="currentColor" stop-opacity=".55"></stop>
                </linearGradient>
                <path
                  fill="url(#Qm2_n1tl8s6UQWGc_CSnRc_MC4pt1iFw8Aw_gr3)"
                  d="M15.349,5.114l0.599-1.797c0.175-0.524-0.108-1.091-0.632-1.265	c-0.527-0.176-1.091,0.108-1.265,0.632l-0.513,1.538C13.044,4.078,12.529,4,12,4s-1.044,0.078-1.539,0.222L9.948,2.684	C9.773,2.16,9.212,1.876,8.684,2.052C8.16,2.226,7.877,2.792,8.052,3.316l0.599,1.797C7.952,5.608,7.322,6.242,6.793,7	h10.414	C16.678,6.242,16.048,5.608,15.349,5.114z"
                ></path>
              </svg>
            </button>
          </TooltipV2>
          <Show when={props.state.reviewVisible}>
            <TooltipV2
              placement="bottom"
              value={
                <>
                  {props.state.reviewLabel}
                  <Show when={props.state.reviewKeybind.length > 0}>
                    <KeybindV2 keys={props.state.reviewKeybind} variant="neutral" />
                  </Show>
                </>
              }
            >
              <button
                type="button"
                aria-label={props.state.reviewLabel}
                aria-expanded={props.state.reviewOpened}
                onClick={() => props.state.onReviewToggle()}
                class="titlebar-icon flex items-center justify-center w-9 md:w-8 h-8 rounded-[6px] hover:bg-[var(--v2-overlay-simple-overlay-hover)] active:bg-[var(--v2-overlay-simple-overlay-pressed)] transition-colors mx-0.5"
              >
                <svg xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" width="20" height="20" viewBox="0 0 24 24">
                  <linearGradient
                    id="nyAukwetlHFdgxhYNGGqsa_Xwx0rOdzQxhO_gr1"
                    x1="5.224"
                    x2="18.135"
                    y1="6.252"
                    y2="19.163"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                    <stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop>
                  </linearGradient>
                  <path
                    fill="url(#nyAukwetlHFdgxhYNGGqsa_Xwx0rOdzQxhO_gr1)"
                    d="M12.491,1.994c-5.38,0-9.492,6.784-9.492,10.962c0,2.238,1.238,4.138,2.935,5.533 c-0.362,0.228-0.742,0.456-1.191,0.714c-0.719,0.413-0.955,1.34-0.535,2.055s1.34,0.955,2.055,0.535 c0.889-0.521,1.639-1.074,2.344-1.665c1.29,0.566,2.621,0.877,3.778,0.877c6.576,0,9.612-5.589,9.612-11.14 C21.996,4.406,16.469,1.994,12.491,1.994z"
                  ></path>
                  <linearGradient
                    id="nyAukwetlHFdgxhYNGGqsb_Xwx0rOdzQxhO_gr2"
                    x1="5.224"
                    x2="18.135"
                    y1="6.252"
                    y2="19.163"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                    <stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop>
                    <stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop>
                  </linearGradient>
                  <path
                    fill="url(#nyAukwetlHFdgxhYNGGqsb_Xwx0rOdzQxhO_gr2)"
                    d="M12.491,2.494c3.739,0,9.004,2.287,9.004,7.371c0,5.296-2.817,10.64-9.112,10.64 c-1.08,0-2.35-0.297-3.577-0.835l-0.284-0.125l-0.238,0.199c-0.764,0.64-1.487,1.154-2.275,1.616 C5.856,21.452,5.681,21.5,5.504,21.5c-0.355,0-0.686-0.19-0.865-0.495c-0.137-0.234-0.175-0.507-0.105-0.769 c0.068-0.256,0.231-0.469,0.458-0.599c0.456-0.262,0.842-0.493,1.209-0.725l0.585-0.369l-0.535-0.44 c-1.256-1.033-2.752-2.764-2.752-5.147C3.499,8.825,7.527,2.494,12.491,2.494 M12.491,1.994c-5.38,0-9.492,6.784-9.492,10.962 c0,2.238,1.238,4.138,2.935,5.533c-0.362,0.228-0.742,0.456-1.191,0.714c-0.719,0.413-0.955,1.34-0.535,2.055 C4.487,21.735,4.989,22,5.504,22c0.258,0,0.52-0.067,0.759-0.207c0.889-0.521,1.639-1.074,2.344-1.665 c1.29,0.566,2.621,0.877,3.778,0.877c6.576,0,9.612-5.589,9.612-11.14C21.996,4.406,16.469,1.994,12.491,1.994L12.491,1.994z"
                  ></path>
                  <linearGradient
                    id="nyAukwetlHFdgxhYNGGqsc_Xwx0rOdzQxhO_gr3"
                    x1="6.844"
                    x2="14.759"
                    y1="10.737"
                    y2="18.651"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".7"></stop>
                    <stop offset=".519" stop-color="currentColor" stop-opacity=".45"></stop>
                    <stop offset="1" stop-color="currentColor" stop-opacity=".55"></stop>
                  </linearGradient>
                  <path
                    fill="url(#nyAukwetlHFdgxhYNGGqsc_Xwx0rOdzQxhO_gr3)"
                    d="M18.036,10.02c-1.061-0.064-1.995,0.024-2.814,0.247c0.309-1.01,0.528-2.044,0.715-3.075	c0.089-0.499-0.223-0.992-0.722-1.117c-0.521-0.13-1.049,0.188-1.179,0.709c0,0-0.451,1.713-0.735,2.513	c-0.42-0.839-1.033-1.558-1.719-2.077c-0.442-0.335-1.068-0.246-1.401,0.194s-0.246,1.068,0.194,1.401	c0.786,0.594,2.005,2.208,1.226,3.976c-0.158,0.358-0.617,0.987-1.295,1.785c-0.159-1.191-0.708-2.321-1.607-3.253	c-0.383-0.396-1.018-0.408-1.414-0.025c-0.397,0.384-0.408,1.018-0.025,1.414c0.961,0.994,1.127,2.025,1.098,2.715	c-0.032,0.741-0.313,1.498-0.875,1.956c-0.886,0.723-1.626,1.182-2.738,1.82c-0.719,0.413-0.955,1.34-0.535,2.055	c0.42,0.715,1.34,0.955,2.055,0.535c1.452-0.852,2.552-1.773,3.649-2.84c0.225-0.221,0.558-0.482,0.95-0.812	c0.386-0.325,2.65-1.123,5.117-1.123c0.553,0,1-0.447,1-1s-0.447-1-1-1c-1.166,0-2.174,0.081-3.081,0.242	c0.382-0.6,0.739-1.216,1.06-1.85c0.527-0.79,1.525-1.527,3.964-1.394c0.541,0.031,1.024-0.389,1.056-0.94	C19.009,10.524,18.587,10.051,18.036,10.02z"
                  ></path>
                </svg>
              </button>
            </TooltipV2>
          </Show>
          <TooltipV2
            placement="bottom"
            value={
              <>
                {language.t("command.terminal.toggle")}
                <Show when={command.keybindParts("terminal.toggle").length > 0}>
                  <KeybindV2 keys={command.keybindParts("terminal.toggle")} variant="neutral" />
                </Show>
              </>
            }
          >
            <button
              type="button"
              aria-label={language.t("command.terminal.toggle")}
              aria-expanded={false}
              onClick={() => command.trigger("terminal.toggle")}
              class="titlebar-icon flex items-center justify-center w-9 md:w-8 h-8 rounded-[6px] hover:bg-[var(--v2-overlay-simple-overlay-hover)] active:bg-[var(--v2-overlay-simple-overlay-pressed)] transition-colors mx-0.5"
            >
              <svg xmlns="http://www.w3.org/2000/svg" x="0px" y="0px" width="20" height="20" viewBox="0 0 24 24">
                <linearGradient
                  id="QV_Z9CslOVmmqbAczy1bTa_UAJgT5Z1sSiH_gr1"
                  x1="6.879"
                  x2="17.121"
                  y1="12.879"
                  y2="23.121"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0" stop-color="currentColor" stop-opacity=".7"></stop>
                  <stop offset=".519" stop-color="currentColor" stop-opacity=".45"></stop>
                  <stop offset="1" stop-color="currentColor" stop-opacity=".55"></stop>
                </linearGradient>
                <path
                  fill="url(#QV_Z9CslOVmmqbAczy1bTa_UAJgT5Z1sSiH_gr1)"
                  d="M18,21H6c-1.657,0-3-1.343-3-3v0c0-1.657,1.343-3,3-3h12c1.657,0,3,1.343,3,3v0	C21,19.657,19.657,21,18,21z M18,17c-0.55,0-1,0.45-1,1s0.45,1,1,1s1-0.45,1-1S18.55,17,18,17z M9,17c-0.552,0-1,0.448-1,1	s0.448,1,1,1s1-0.448,1-1S9.552,17,9,17z M12,17c-0.552,0-1,0.448-1,1s0.448,1,1,1s1-0.448,1-1S12.552,17,12,17z M6,17	c-0.552,0-1,0.448-1,1s0.448,1,1,1s1-0.448,1-1S6.552,17,6,17z"
                ></path>
                <linearGradient
                  id="QV_Z9CslOVmmqbAczy1bTb_UAJgT5Z1sSiH_gr2"
                  x1="3.879"
                  x2="20.121"
                  y1="3.879"
                  y2="20.121"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                  <stop offset="1" stop-color="currentColor" stop-opacity=".3"></stop>
                </linearGradient>
                <path
                  fill="url(#QV_Z9CslOVmmqbAczy1bTb_UAJgT5Z1sSiH_gr2)"
                  d="M18,21H6c-1.657,0-3-1.343-3-3V6c0-1.657,1.343-3,3-3h12c1.657,0,3,1.343,3,3v12	C21,19.657,19.657,21,18,21z"
                ></path>
                <linearGradient
                  id="QV_Z9CslOVmmqbAczy1bTc_UAJgT5Z1sSiH_gr3"
                  x1="3.879"
                  x2="20.121"
                  y1="3.879"
                  y2="20.121"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0" stop-color="currentColor" stop-opacity=".6"></stop>
                  <stop offset=".493" stop-color="currentColor" stop-opacity="0"></stop>
                  <stop offset=".997" stop-color="currentColor" stop-opacity=".3"></stop>
                </linearGradient>
                <path
                  fill="url(#QV_Z9CslOVmmqbAczy1bTc_UAJgT5Z1sSiH_gr3)"
                  d="M18,3.5c1.378,0,2.5,1.122,2.5,2.5v12c0,1.378-1.122,2.5-2.5,2.5H6	c-1.378,0-2.5-1.122-2.5-2.5V6c0-1.378,1.122-2.5,2.5-2.5H18 M18,3H6C4.343,3,3,4.343,3,6v12c0,1.657,1.343,3,3,3h12	c1.657,0,3-1.343,3-3V6C21,4.343,19.657,3,18,3L18,3z"
                ></path>
              </svg>
            </button>
          </TooltipV2>
        </div>
      </Show>
    </div>
  )
}
