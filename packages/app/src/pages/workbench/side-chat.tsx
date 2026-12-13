import { MemoryRouter, Route, useLocation, useNavigate } from "@solidjs/router"
import { makeEventListener } from "@solid-primitives/event-listener"
import { base64Encode } from "@trapgaint-ai/core/util/encode"
import { batch, createEffect, createMemo, on, Show, Suspense, type ParentProps } from "solid-js"
import { DraftRoute, TargetSessionRoute } from "@/app"
import { ShellLoading } from "@/components/shell-loading"
import { readSessionTabsRemovedDetail, SESSION_TABS_REMOVED_EVENT } from "@/components/titlebar-session-events"
import { useGlobal } from "@/context/global"
import { useLanguage } from "@/context/language"
import { currentRoute } from "@/context/layout"
import type { PromptModel } from "@/context/prompt-state"
import { ServerConnection } from "@/context/server"
import { tabKey, TabsProvider, useTabs } from "@/context/tabs"
import { sessionTitle } from "@/utils/session-title"

export type SideChatContext = {
  server: ServerConnection.Key
  directory: string
  draftID?: string
  session?: { id: string; title?: string; directory?: string }
  selectSession: (sessionID: string) => void
  moveToPrimary: (closeSide: () => void) => boolean
}

type SideChatProps = {
  server: ServerConnection.Key
  directory: string
  model?: PromptModel
  sessionID?: string
  onTitle?: (title: string) => void
  onContext?: (info: SideChatContext) => void
}

export function WorkbenchSideChat(props: SideChatProps) {
  const primary = useTabs()
  const namespace = () => "side-chat." + base64Encode(JSON.stringify([props.server, props.directory]))
  return (
    <Show when={namespace()} keyed>
      {(key) => {
        let requested = props.sessionID
        return (
          <MemoryRouter
            explicitLinks
            preload={false}
            root={(route) => (
              <TabsProvider namespace={key}>
                <SideChatFrame {...props} primary={primary}>
                  {route.children}
                </SideChatFrame>
              </TabsProvider>
            )}
          >
            <Route path="/new-session" component={DraftRoute} />
            <Route path="/server/:serverKey/session/:id" component={TargetSessionRoute} />
            <Route
              path="*"
              component={() => {
                const initial = requested
                requested = undefined
                return (
                  <OpenSideChat
                    server={props.server}
                    directory={props.directory}
                    model={props.model}
                    sessionID={initial}
                  />
                )
              }}
            />
          </MemoryRouter>
        )
      }}
    </Show>
  )
}

function OpenSideChat(props: SideChatProps) {
  const tabs = useTabs()
  createEffect(
    on(
      () => tabs.ready() && tabs.recentReady(),
      (ready) => {
        if (!ready) return
        if (props.sessionID) {
          tabs.select(tabs.addSessionTab({ server: props.server, sessionId: props.sessionID }))
          return
        }
        const tab = tabs.recent() ?? tabs.store.at(-1)
        if (tab) return tabs.select(tab)
        void tabs.newDraft({ server: props.server, directory: props.directory }, "", props.model)
      },
    ),
  )
  return <ShellLoading />
}

function SideChatFrame(props: ParentProps<SideChatProps & { primary: ReturnType<typeof useTabs> }>) {
  const global = useGlobal()
  const language = useLanguage()
  const tabs = useTabs()
  const location = useLocation()
  const navigate = useNavigate()
  const route = createMemo(() => currentRoute(location.pathname, location.search))
  const tab = createMemo(() => {
    const active = route()
    if (active.type === "draft") return tabs.store.find((tab) => tab.type === "draft" && tab.draftID === active.draftID)
    if (active.type === "session")
      return tabs.store.find(
        (tab) => tab.type === "session" && tab.server === active.server && tab.sessionId === active.sessionId,
      )
  })
  const session = createMemo(() => {
    const active = route()
    if (active.type !== "session") return
    const server = global.servers.list().find((item) => ServerConnection.key(item) === active.server)
    return server && global.ensureServerCtx(server).sync.session.peek(active.sessionId)
  })
  let moved = false
  const moveToPrimary = (closeSide: () => void) => {
    const current = tab()
    if (moved || !current || !props.primary.ready()) return false
    return batch(() => {
      const transfer = tabs.take(current)
      if (!transfer) return false
      moved = true
      props.primary.adopt(transfer)
      closeSide()
      return true
    })
  }
  const selectSession = (sessionID: string) => {
    if (moved) return
    tabs.select(tabs.addSessionTab({ server: tab()?.server ?? props.server, sessionId: sessionID }))
  }
  makeEventListener(window, SESSION_TABS_REMOVED_EVENT, (event) => {
    const detail = readSessionTabsRemovedDetail(event)
    if (detail) tabs.removeSessions(detail)
  })
  createEffect(
    on([route, tabs.ready], ([active, ready]) => {
      if (moved || !ready || active.type !== "session" || !active.server) return
      if (!tab()) tabs.addSessionTab({ server: active.server, sessionId: active.sessionId })
    }),
  )
  createEffect(() => {
    if (moved || !tabs.ready()) return
    const current = tab()
    if (!current) return
    tabs.remember(current)
    const info = session()
    if (current.type === "session" && info) tabs.rememberSessionInfo(current, info)
  })
  const context = createMemo<SideChatContext>(() => {
    const active = route()
    const current = tab()
    if (active.type !== "session" || !active.server) {
      return {
        server: current?.server ?? props.server,
        directory: current?.type === "draft" ? (current.worktree ?? current.directory) : props.directory,
        draftID: active.type === "draft" ? active.draftID : undefined,
        session: undefined,
        selectSession,
        moveToPrimary,
      }
    }
    const cached = current && tabs.info[tabKey(current)]
    const directory = session()?.directory ?? cached?.directory
    return {
      server: active.server,
      directory: directory ?? props.directory,
      draftID: undefined,
      session: { id: active.sessionId, title: session()?.title ?? cached?.title, directory },
      selectSession,
      moveToPrimary,
    }
  })
  createEffect(
    on(context, (info) => {
      props.onContext?.(info)
      props.onTitle?.(sessionTitle(info.session?.title) || language.t("workbench.newChat"))
    }),
  )
  return (
    <div
      class="wb-side-chat-route"
      on:click={(event) => {
        if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
          return
        const link = event.target instanceof Element && event.target.closest<HTMLAnchorElement>("a[link]")
        if (!link || link.target || link.hasAttribute("download") || link.relList.contains("external")) return
        const url = new URL(link.href, document.baseURI)
        if (
          url.origin !== window.location.origin ||
          !/^\/(new-session|server\/[^/]+\/session\/[^/]+)\/?$/.test(url.pathname)
        )
          return
        // The outer desktop router also listens on document. Handle this pane's route links before they reach it.
        event.preventDefault()
        navigate(url.pathname + url.search + url.hash)
      }}
    >
      <Suspense fallback={<ShellLoading />}>{props.children}</Suspense>
    </div>
  )
}
