import { createMemo, createResource, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { SessionMessageInfo } from "@trapgaint-ai/client/promise"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { Dialog } from "@trapgaint-ai/ui/dialog"
import { MenuV2 } from "@trapgaint-ai/ui/v2/menu-v2"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { useOpenInApp } from "@/components/session/open-in-app"
import { useCommand } from "@/context/command"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import type { DirectorySDK } from "@/context/sdk"
import { useTabs } from "@/context/tabs"
import { archiveHomeSession } from "@/pages/home-session-archive"
import { showToast } from "@/utils/toast"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import "./chat-actions.css"

type Action = {
  label: string
  icon: string
  shortcut?: string
  disabled?: boolean
  run?: () => void | Promise<void>
  children?: Action[]
}

export function ChatActions(props: {
  session?: { id: string; title?: string; directory?: string }
  server?: ServerConnection.Any
  directory?: string
  split?: (direction: "right" | "down") => void
  close?: () => void
  panel?: boolean
  openSession?: (sessionID: string) => void
}) {
  const global = useGlobal()
  const language = useLanguage()
  const command = useCommand()
  const platform = usePlatform()
  const tabs = useTabs()
  const dialog = useDialog()
  const [state, setState] = createStore({ open: false, opened: false, filter: "", busy: false })
  const ctx = createMemo(() => props.server && global.ensureServerCtx(props.server))
  const directory = () => props.session?.directory ?? props.directory
  const sdk = createMemo(() => {
    const path = directory()
    return path ? ctx()?.sdk.ensureDirSdkContext(path) : undefined
  })
  const [protocol] = createResource(
    () => ctx()?.sdk,
    (sdk) => sdk.protocol,
  )
  const apps = useOpenInApp({
    directory: () => directory() ?? "",
    enabled: () =>
      state.opened && !!directory() && directory() !== SYSTEM_WORKSPACE && ServerConnection.local(props.server),
  })
  const editors = () =>
    apps
      .options()
      .filter(
        (app) =>
          "openWith" in app &&
          ["vscode", "cursor", "zed", "textmate", "antigravity", "xcode", "android-studio", "sublime-text"].includes(
            app.id,
          ),
      )
  const title = () => language.t(props.panel ? "workbench.chat.panelActions" : "workbench.chatActions")
  const failed = (cause: unknown) =>
    showToast({
      title: language.t("common.requestFailed"),
      variant: "error",
      description: cause instanceof Error ? cause.message : String(cause),
    })
  const execute = (action: Action) => {
    if (!action.run || action.disabled || state.busy) return
    setState("busy", true)
    void Promise.resolve()
      .then(action.run)
      .catch(failed)
      .finally(() => setState("busy", false))
  }
  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text)
    showToast({ title: language.t("session.share.copy.copied"), variant: "success" })
  }

  const actions = createMemo((): Action[][] => {
    const split: Action[] = props.split
      ? [
          {
            label: language.t("workbench.splitDown"),
            icon: "split-vertical",
            shortcut: command.keybind("workbench.splitDown"),
            run: () => props.split?.("down"),
          },
          {
            label: language.t("workbench.splitRight"),
            icon: "split-horizontal",
            shortcut: command.keybind("workbench.splitRight"),
            run: () => props.split?.("right"),
          },
        ]
      : []
    if (props.close)
      split.push({
        label: language.t("workbench.chat.closePanel"),
        icon: "close",
        shortcut: command.keybind("tab.close"),
        run: props.close,
      })
    const path = directory()
    const installed =
      path && path !== SYSTEM_WORKSPACE && ServerConnection.local(props.server) && platform.openPath
        ? editors().flatMap((app): Action[] =>
            "openWith" in app
              ? [{ label: app.label, icon: "code", run: () => platform.openPath?.(path, app.openWith) }]
              : [],
          )
        : []
    const ide: Action = {
      label: language.t(props.session ? "workbench.chat.openInIDE" : "workbench.chat.editInIDE"),
      icon: "code",
      disabled: !installed.length,
      run: installed.length === 1 ? installed[0].run : undefined,
      children: installed.length > 1 ? installed : undefined,
    }
    const session = props.session
    const connection = props.server
    const target = ctx()
    const client = sdk()
    const editor = platform.os === "android" ? [] : [ide]
    const phone: Action[] =
      platform.os === "android"
        ? [
            { label: language.t("workbench.newChat"), icon: "add", run: () => command.trigger("tab.new") },
            { label: language.t("workbench.rail.label"), icon: "files", run: () => command.trigger("workbench.apps") },
            {
              label: language.t("common.search.placeholder"),
              icon: "search",
              run: () => command.trigger("workbench.search"),
            },
            {
              label: language.t("sidebar.settings"),
              icon: "settings-gear",
              run: () => command.trigger("settings.open"),
            },
          ]
        : []
    if (!session || !target || !connection || !client || !path)
      return [phone, split, editor].filter((group) => group.length)
    const source = target.sync.child(path, { bootstrap: false })[0]
    const copied: Action[] = [
      { label: language.t("workbench.chat.copyID"), icon: "key", run: () => copy(session.id) },
      {
        label: language.t("workbench.chat.copyTranscript"),
        icon: "comment-discussion",
        run: async () => copy(await transcript(client, session.id, language)),
      },
    ]
    const branch = source.vcs?.branch
    if (branch)
      copied.splice(1, 0, {
        label: language.t("workbench.chat.branchClipboard"),
        icon: "git-branch",
        run: () => copy(branch),
      })
    const url = target.sync.session.peek(session.id)?.share?.url
    if (url) copied.push({ label: language.t("session.share.copy.copyLink"), icon: "link", run: () => copy(url) })
    return [
      phone,
      split,
      [
        {
          label: language.t("common.rename"),
          icon: "edit",
          run: () => {
            dialog.show(() => (
              <Rename
                title={session.title ?? ""}
                save={async (title) => {
                  await client.api.session.rename({ sessionID: session.id, title })
                  const current = target.sync.session.peek(session.id)
                  if (current) target.sync.session.remember({ ...current, title })
                }}
              />
            ))
          },
        },
      ],
      [
        {
          label: language.t("workbench.chat.fork"),
          icon: "repo-forked",
          run: async () => {
            const child = await client.api.session.fork({ sessionID: session.id })
            if (props.openSession) return props.openSession(child.id)
            tabs.select(tabs.addSessionTab({ server: ServerConnection.key(connection), sessionId: child.id }))
          },
        },
      ],
      [{ label: language.t("workbench.chat.copy"), icon: "copy", children: copied }, ...editor],
      ...(protocol() === "v1"
        ? [
            [
              {
                label: language.t("common.archive"),
                icon: "archive",
                run: () =>
                  archiveHomeSession({
                    server: ServerConnection.key(connection),
                    session: { id: session.id, directory: path },
                    archive: (id) =>
                      client.client.session.update(
                        { sessionID: id, directory: path, time: { archived: Date.now() } },
                        { throwOnError: true },
                      ),
                    remove: () => {
                      const [, set] = target.sync.child(path, { bootstrap: false })
                      set("session", (items) => items.filter((item) => item.id !== session.id))
                      target.sync.session.evict(session.id)
                    },
                    onError: failed,
                  }),
              },
            ],
          ]
        : []),
    ].filter((group) => group.length > 0)
  })
  const groups = createMemo(() => {
    const query = state.filter.trim().toLowerCase()
    if (!query) return actions()
    return actions()
      .map((group) =>
        group.flatMap((action) => {
          if (action.label.toLowerCase().includes(query)) return [action]
          return action.children?.filter((child) => child.label.toLowerCase().includes(query)) ?? []
        }),
      )
      .filter((group) => group.length > 0)
  })
  let filter: HTMLInputElement | undefined
  let list: HTMLDivElement | undefined
  const item = (action: Action) => (
    <MenuV2.Item disabled={action.disabled || state.busy} shortcut={action.shortcut} onSelect={() => execute(action)}>
      <span class={`codicon codicon-${action.icon}`} aria-hidden="true" />
      {action.label}
    </MenuV2.Item>
  )
  return (
    <MenuV2
      placement="bottom-end"
      gutter={4}
      modal={false}
      open={state.open}
      onOpenChange={(open) => setState({ open, opened: state.opened || open, filter: "" })}
    >
      <MenuV2.Trigger class="wb-action" aria-label={title()} title={title()}>
        <Show when={platform.os === "android"} fallback={<span class="codicon codicon-ellipsis" aria-hidden="true" />}>
          <WorkbenchIcon name="more" />
        </Show>
      </MenuV2.Trigger>
      <MenuV2.Portal>
        <MenuV2.Content
          class="wb-chat-actions"
          aria-label={title()}
          ref={list}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            if (platform.os !== "android") requestAnimationFrame(() => filter?.focus())
          }}
        >
          <input
            ref={filter}
            type="search"
            class="wb-chat-actions-filter"
            placeholder={language.t("workbench.chat.filter")}
            aria-label={language.t("workbench.chat.filter")}
            value={state.filter}
            onInput={(event) => setState("filter", event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" || event.key === "Tab") return
              event.stopPropagation()
              if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return
              event.preventDefault()
              const choices = list?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([data-disabled])')
              const choice = choices?.[event.key === "ArrowUp" ? choices.length - 1 : 0]
              if (event.key === "Enter") {
                const first = groups()
                  .flat()
                  .find((action) => !action.disabled)
                if (first?.run) {
                  setState("open", false)
                  execute(first)
                  return
                }
                choice?.focus()
                choice?.dispatchEvent(
                  new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
                )
                return
              }
              choice?.focus()
            }}
          />
          <For
            each={groups()}
            fallback={<div class="wb-chat-actions-empty">{language.t("workbench.chat.noActions")}</div>}
          >
            {(group, index) => (
              <>
                <Show when={index() > 0}>
                  <MenuV2.Separator />
                </Show>
                <For each={group}>
                  {(action) => (
                    <Show when={action.children} fallback={item(action)}>
                      {(children) => (
                        <MenuV2.Sub>
                          <MenuV2.SubTrigger>
                            <span class={`codicon codicon-${action.icon}`} aria-hidden="true" />
                            {action.label}
                          </MenuV2.SubTrigger>
                          <MenuV2.Portal>
                            <MenuV2.SubContent class="wb-chat-actions wb-chat-actions-sub">
                              <For each={children()}>{item}</For>
                            </MenuV2.SubContent>
                          </MenuV2.Portal>
                        </MenuV2.Sub>
                      )}
                    </Show>
                  )}
                </For>
              </>
            )}
          </For>
        </MenuV2.Content>
      </MenuV2.Portal>
    </MenuV2>
  )
}

function Rename(props: { title: string; save: (title: string) => Promise<void> }) {
  const language = useLanguage()
  const dialog = useDialog()
  const [state, set] = createStore({ title: props.title, busy: false, error: "" })
  return (
    <Dialog title={language.t("common.rename")} fit>
      <form
        class="wb-chat-action-rename"
        onSubmit={(event) => {
          event.preventDefault()
          if (!state.title.trim() || state.busy) return
          set({ busy: true, error: "" })
          void props
            .save(state.title.trim())
            .then(() => dialog.close())
            .catch((cause) => set({ busy: false, error: cause instanceof Error ? cause.message : String(cause) }))
        }}
      >
        <input
          autofocus
          aria-label={language.t("common.rename")}
          value={state.title}
          onFocus={(event) => event.currentTarget.select()}
          onInput={(event) => set("title", event.currentTarget.value)}
        />
        <Show when={state.error}>
          <span role="alert">{state.error}</span>
        </Show>
        <div>
          <button type="button" onClick={() => dialog.close()}>
            {language.t("common.cancel")}
          </button>
          <button type="submit" disabled={!state.title.trim() || state.busy}>
            {language.t("common.save")}
          </button>
        </div>
      </form>
    </Dialog>
  )
}

async function transcript(client: DirectorySDK, sessionID: string, language: ReturnType<typeof useLanguage>) {
  const block = (role: "user" | "assistant", text: string) =>
    text.trim() ? [language.t(`workbench.chat.${role}`) + "\n" + text.trim()] : []
  if ((await client.protocol) === "v1") {
    const result = await client.client.session.messages({ sessionID }, { throwOnError: true })
    return result.data
      .flatMap((message) =>
        block(
          message.info.role,
          message.parts
            .flatMap((part) => (part.type === "text" && !part.synthetic && !part.ignored ? [part.text] : []))
            .join("\n\n"),
        ),
      )
      .join("\n\n")
  }
  const first = await client.api.message.list({ sessionID, order: "asc", limit: 100 })
  const messages: SessionMessageInfo[] = [...first.data]
  let cursor = first.cursor.next
  while (cursor) {
    const page = await client.api.message.list({ sessionID, limit: 100, cursor })
    messages.push(...page.data)
    cursor = page.cursor.next
  }
  return messages
    .flatMap((message) => {
      if (message.type === "user") return block("user", message.text)
      if (message.type === "assistant")
        return block(
          "assistant",
          message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n"),
        )
      return []
    })
    .join("\n\n")
}
