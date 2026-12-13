import { base64Encode } from "@trapgaint-ai/core/util/encode"
import { getFilename } from "@trapgaint-ai/core/util/path"
import { FileIcon } from "@trapgaint-ai/ui/file-icon"
import { useSearchParams } from "@solidjs/router"
import { createQuery } from "@tanstack/solid-query"
import { createEffect, createMemo, For, lazy, Match, on, Show, Suspense, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { Persist, persisted } from "@/utils/persist"
import { SessionRouteKey, SessionStateKey } from "@/utils/server-scope"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import "./context-rail.css"

const Preview = lazy(async () => {
  const { SessionPreviewTab } = await import("@/pages/session/session-preview-tab")
  return { default: SessionPreviewTab }
})

const views = ["files", "changes", "terminal", "browser", "canvas", "sideChat"] as const
type Pane = (typeof views)[number]
type RailProps = {
  directory?: string
  file?: { path: string }
  pane?: { sessionID?: string; draftID?: string }
  newAgent: () => void
  onOpenSessionPanel?: () => void
}

export function AgentContextRail(props: RailProps) {
  const sdk = useServerSDK()
  const layout = useLayout()
  const [search] = useSearchParams<{ agentView?: string }>()
  const session = createMemo(() => {
    if (props.pane) return props.pane.sessionID
    const route = layout.route()
    return route.type === "session" ? route.sessionId : undefined
  })
  const chat = createMemo(() => {
    if (props.pane) return props.pane.draftID ? "draft-" + props.pane.draftID : props.pane.sessionID
    const route = layout.route()
    return route.type === "draft" ? "draft-" + route.draftID : session()
  })
  const identity = createMemo(() => JSON.stringify([sdk().scope, props.directory, chat()]))
  return (
    <Show when={identity()} keyed>
      {(_) => (
        <RailNavigation
          {...props}
          session={session()}
          chat={chat()}
          sessionVisible={!!session() && !search.agentView}
        />
      )}
    </Show>
  )
}

function RailNavigation(props: RailProps & { session?: string; chat?: string; sessionVisible: boolean }) {
  const language = useLanguage()
  const sdk = useServerSDK()
  const layout = useLayout()
  const command = useCommand()
  const platform = usePlatform()
  const directory = () => props.directory ?? SYSTEM_WORKSPACE
  const key = createMemo(() =>
    SessionStateKey.from(sdk().scope, SessionRouteKey.fromRoute(base64Encode(directory()), props.session)),
  )
  const view = layout.view(key)
  const [state, setState] = createStore({
    pane: undefined as Exclude<Pane, "sideChat"> | undefined,
    picked: undefined as { path: string } | undefined,
  })
  createEffect(
    on(
      () => [props.file, props.file?.path] as const,
      ([file, path]) => {
        if (file && path && props.directory) setState({ pane: "files", picked: { path } })
      },
    ),
  )
  const menu = () => setState({ pane: undefined, picked: undefined })
  const select = (pane: Pane) => {
    if (pane === "sideChat") return props.newAgent()
    if (props.sessionVisible && (pane === "changes" || pane === "browser")) {
      const panel = pane === "changes" ? view.reviewPanel : view.preview
      if (props.onOpenSessionPanel) {
        panel.open()
        props.onOpenSessionPanel()
        return
      }
      return panel.toggle()
    }
    setState({ pane, picked: undefined })
  }
  return (
    <section class="wb-context-rail" aria-label={language.t("workbench.rail.label")}>
      <Show
        when={state.pane}
        fallback={
          <>
            <p class="wb-context-location" title={props.directory}>
              {props.directory
                ? language.t("workbench.rail.project", { project: getFilename(props.directory) || props.directory })
                : language.t(platform.os === "macos" ? "workbench.rail.localMac" : "workbench.rail.local")}
            </p>
            <nav class="wb-context-list" aria-label={language.t("workbench.rail.label")}>
              <For
                each={
                  platform.os === "android"
                    ? views.filter(
                        (pane) => pane !== "sideChat" && (pane !== "terminal" || sdk().server.type !== "sidecar"),
                      )
                    : views
                }
              >
                {(pane) => (
                  <button
                    type="button"
                    class="wb-context-item"
                    onClick={() => select(pane)}
                    aria-pressed={
                      props.sessionVisible && pane === "changes"
                        ? view.reviewPanel.opened()
                        : props.sessionVisible && pane === "browser"
                          ? view.preview.opened()
                          : undefined
                    }
                  >
                    <WorkbenchIcon name={pane === "sideChat" ? "new-chat" : pane} />
                    {language.t(`workbench.rail.${pane}`)}
                  </button>
                )}
              </For>
            </nav>
          </>
        }
      >
        <header class="wb-context-heading">
          <button
            type="button"
            class="wb-context-back"
            onClick={menu}
            title={language.t("workbench.rail.back")}
            aria-label={language.t("workbench.rail.back")}
          >
            <WorkbenchIcon name="back" />
          </button>
          {language.t(`workbench.rail.${state.pane ?? "label"}`)}
        </header>
        <Switch>
          <Match when={state.pane === "files"}>
            <Show
              when={props.directory}
              keyed
              fallback={<p class="wb-context-message">{language.t("workbench.rail.noFolder")}</p>}
            >
              {(dir) => <ContextFiles directory={dir} file={state.picked} />}
            </Show>
          </Match>
          <Match when={state.pane === "changes"}>
            <Show
              when={props.directory}
              keyed
              fallback={<p class="wb-context-message">{language.t("workbench.rail.noFolder")}</p>}
            >
              {(directory) => <ContextChanges directory={directory} />}
            </Show>
          </Match>
          <Match when={state.pane === "browser"}>
            <Suspense fallback={<p class="wb-context-message">{language.t("common.loading")}</p>}>
              <Preview servers={() => []} />
            </Suspense>
          </Match>
          <Match when={state.pane === "terminal"}>
            <ContextTerminals
              directory={directory()}
              sessionVisible={props.sessionVisible}
              open={(existing) => {
                menu()
                if (existing) view.terminal.open()
                else command.trigger("terminal.new")
              }}
            />
          </Match>
          <Match when={state.pane === "canvas"}>
            <ContextCanvas directory={directory()} session={props.chat} />
          </Match>
        </Switch>
      </Show>
    </section>
  )
}

function ContextFiles(props: { directory: string; file?: { path: string } }) {
  const language = useLanguage()
  const server = useServerSDK()
  const client = createMemo(() => server().createClient({ directory: props.directory, throwOnError: true }))
  const [state, setState] = createStore({ folder: "", selected: "" })
  const parent = (path: string) => path.split("/").slice(0, -1).join("/")
  createEffect(
    on(
      () => [props.file, props.file?.path] as const,
      ([, requested]) => {
        if (!requested) return
        const prefix = props.directory.replaceAll("\\", "/").replace(/\/$/, "") + "/"
        const path = requested.replaceAll("\\", "/")
        const relative = path.startsWith(prefix) ? path.slice(prefix.length) : path
        setState({ folder: parent(relative), selected: relative })
      },
    ),
  )
  const entries = createQuery(() => ({
    queryKey: ["agents-context-files", server().scope, props.directory, state.folder] as const,
    enabled: !state.selected,
    retry: false,
    queryFn: ({ signal }) =>
      server()
        .api.file.list({ location: { directory: props.directory }, path: state.folder }, { signal })
        .then((response) =>
          [...response.data].sort((a, b) =>
            a.type === b.type ? a.path.localeCompare(b.path) : a.type === "directory" ? -1 : 1,
          ),
        ),
  }))
  const document = createQuery(() => ({
    queryKey: ["agents-context-file", server().scope, props.directory, state.selected] as const,
    enabled: !!state.selected,
    retry: false,
    queryFn: ({ signal }) =>
      client()
        .file.read({ path: state.selected }, { signal })
        .then((response) => response.data),
  }))
  return (
    <div class="wb-context-detail">
      <div class="wb-context-path">
        <Show when={state.selected || state.folder}>
          <button
            type="button"
            class="wb-context-back"
            title={language.t("workbench.rail.up")}
            aria-label={language.t("workbench.rail.up")}
            onClick={() => (state.selected ? setState("selected", "") : setState("folder", parent(state.folder)))}
          >
            <WorkbenchIcon name="back" />
          </button>
        </Show>
        <span title={state.selected || state.folder || props.directory}>
          {state.selected || state.folder || getFilename(props.directory)}
        </span>
      </div>
      <Show
        when={!state.selected}
        fallback={
          <Switch>
            <Match when={document.isPending}>
              <p class="wb-context-message">{language.t("common.loading")}</p>
            </Match>
            <Match when={document.isError}>
              <p class="wb-context-message" role="alert">
                {document.error?.message}
              </p>
            </Match>
            <Match when={document.data?.type === "binary"}>
              <p class="wb-context-message">{language.t("session.files.binaryContent")}</p>
            </Match>
            <Match when={document.data}>
              <pre class="wb-context-source">{document.data?.content}</pre>
            </Match>
          </Switch>
        }
      >
        <Switch>
          <Match when={entries.isPending}>
            <p class="wb-context-message">{language.t("common.loading")}</p>
          </Match>
          <Match when={entries.isError}>
            <p class="wb-context-message" role="alert">
              {entries.error?.message}
            </p>
          </Match>
          <Match when={entries.isSuccess}>
            <For each={entries.data} fallback={<p class="wb-context-message">{language.t("session.files.empty")}</p>}>
              {(entry) => (
                <button
                  type="button"
                  class="wb-context-entry"
                  title={entry.path}
                  onClick={() =>
                    entry.type === "directory" ? setState("folder", entry.path) : setState("selected", entry.path)
                  }
                >
                  <FileIcon node={{ path: entry.path, type: entry.type }} />
                  <span>{getFilename(entry.path)}</span>
                </button>
              )}
            </For>
          </Match>
        </Switch>
      </Show>
    </div>
  )
}

function ContextChanges(props: { directory: string }) {
  const sdk = useServerSDK()
  const language = useLanguage()
  const changes = createQuery(() => ({
    queryKey: ["agents-context-changes", sdk().scope, props.directory] as const,
    retry: false,
    queryFn: ({ signal }) =>
      sdk()
        .api.vcs.status({ location: { directory: props.directory } }, { signal })
        .then((result) => result.data),
  }))
  return (
    <div class="wb-context-detail">
      <Switch>
        <Match when={changes.isPending}>
          <p class="wb-context-message">{language.t("common.loading")}</p>
        </Match>
        <Match when={changes.isError}>
          <p class="wb-context-message" role="alert">
            {changes.error?.message}
          </p>
        </Match>
        <Match when={changes.isSuccess}>
          <For
            each={changes.data}
            fallback={<p class="wb-context-message">{language.t("session.review.noChanges")}</p>}
          >
            {(change) => (
              <div class="wb-context-entry" title={change.file}>
                <FileIcon node={{ path: change.file, type: "file" }} />
                <span>{change.file}</span>
                <small class="wb-context-count">
                  +{change.additions} −{change.deletions}
                </small>
              </div>
            )}
          </For>
        </Match>
      </Switch>
    </div>
  )
}

function ContextTerminals(props: { directory: string; sessionVisible: boolean; open: (existing: boolean) => void }) {
  const server = useServerSDK()
  const language = useLanguage()
  // The session terminal automatically starts a shell when its window opens.
  // The rail lists terminals first and leaves launching one to the explicit action.
  const terminals = createQuery(() => ({
    queryKey: ["agents-context-terminals", server().scope, props.directory] as const,
    queryFn: ({ signal }) =>
      server()
        .api.pty.list({ location: { directory: props.directory } }, { signal })
        .then((response) => response.data),
    retry: false,
  }))
  return (
    <div class="wb-context-detail">
      <Switch>
        <Match when={terminals.isPending}>
          <p class="wb-context-message">{language.t("common.loading")}</p>
        </Match>
        <Match when={terminals.isError}>
          <p class="wb-context-message" role="alert">
            {terminals.error?.message}
          </p>
        </Match>
        <Match when={terminals.isSuccess}>
          <For
            each={terminals.data}
            fallback={<p class="wb-context-message">{language.t("workbench.rail.noTerminals")}</p>}
          >
            {(terminal) => (
              <div class="wb-context-entry">
                <WorkbenchIcon name="terminal" />
                <span>{terminal.title}</span>
              </div>
            )}
          </For>
          <Show when={props.sessionVisible}>
            <button type="button" class="wb-context-open" onClick={() => props.open(!!terminals.data?.length)}>
              {language.t(terminals.data?.length ? "workbench.rail.openTerminal" : "command.terminal.new")}
            </button>
          </Show>
        </Match>
      </Switch>
    </div>
  )
}

function ContextCanvas(props: { directory: string; session?: string }) {
  const server = useServerSDK()
  const language = useLanguage()
  const [note, setNote, , ready] = persisted(
    Persist.serverScoped(server().scope, props.directory, props.session, "agents.canvas"),
    createStore({ text: "" }),
  )
  return (
    <textarea
      class="wb-context-canvas"
      aria-label={language.t("workbench.rail.canvas")}
      placeholder={language.t("workbench.rail.notes")}
      readOnly={!ready()}
      value={note.text}
      onInput={(event) => setNote("text", event.currentTarget.value)}
    />
  )
}
