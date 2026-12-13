import { For, Show, batch, createEffect, createMemo, on, onCleanup } from "solid-js"
import { createStore } from "solid-js/store"
import { MenuV2 } from "@trapgaint-ai/ui/v2/menu-v2"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { previewUrlAllowed, type PreviewServer } from "./preview-server"
import "@vscode/codicons/dist/codicon.css"
import "./session-preview-tab.css"

const bare = (value: string) => value.replace(/^https?:\/\//, "")

export function SessionPreviewTab(props: { servers: () => PreviewServer[] }) {
  const language = useLanguage()
  const platform = usePlatform()
  // Cross-origin frames own their internal history. Only track addresses sent from this toolbar.
  const [store, setStore] = createStore({
    history: [] as string[],
    index: -1,
    draft: "",
    editing: false,
    pinned: false,
    loading: false,
  })
  const current = () => store.history[store.index] ?? ""
  const newest = createMemo(() => props.servers()[0]?.url)
  const invalid = createMemo(() => !!store.draft.trim() && !previewUrlAllowed(store.draft))
  let frame: HTMLIFrameElement | undefined
  let field: HTMLInputElement | undefined
  let settle: ReturnType<typeof setTimeout> | undefined
  const settled = () => {
    clearTimeout(settle)
    setStore("loading", false)
  }
  onCleanup(() => clearTimeout(settle))

  const visit = (value: string, source: "user" | "detected" | number = "user") => {
    const url = previewUrlAllowed(value)
    if (!url) return
    const same = current() === url
    // An unreachable server may never emit a frame load or error event.
    clearTimeout(settle)
    settle = setTimeout(settled, 15_000)
    batch(() => {
      if (typeof source === "number") setStore("index", source)
      if (typeof source !== "number" && !same) {
        const history = [...store.history.slice(0, store.index + 1), url]
        setStore({ history, index: history.length - 1 })
      }
      setStore({ draft: url, loading: true, pinned: source !== "detected" })
    })
    // A repeated address is a reload. Changes propagate through the reactive src below.
    if (same && frame) frame.src = url
    field?.blur()
  }

  createEffect(
    on([newest, () => store.editing], ([url, editing]) => {
      if (!url || editing || store.pinned || url === current()) return
      visit(url, "detected")
    }),
  )

  return (
    <div data-component="session-preview">
      <div data-slot="preview-toolbar" role="group" aria-label={language.t("session.tab.preview")}>
        <PreviewAction
          icon="arrow-left"
          label={language.t("common.goBack")}
          disabled={store.index < 1}
          click={() => visit(store.history[store.index - 1], store.index - 1)}
        />
        <PreviewAction
          icon="arrow-right"
          label={language.t("common.goForward")}
          disabled={store.index + 1 >= store.history.length}
          click={() => visit(store.history[store.index + 1], store.index + 1)}
        />
        <PreviewAction
          icon="refresh"
          label={language.t("session.preview.reload")}
          disabled={!current()}
          click={() => visit(current(), store.pinned ? "user" : "detected")}
        />
        <form
          onSubmit={(event) => {
            event.preventDefault()
            visit(store.draft)
          }}
        >
          <input
            ref={field}
            dir="ltr"
            inputmode="url"
            enterkeyhint="go"
            value={store.editing ? store.draft : bare(current())}
            spellcheck={false}
            autocapitalize="off"
            autocomplete="off"
            aria-label={language.t("session.preview.url")}
            aria-invalid={invalid() || undefined}
            placeholder={language.t("session.preview.url.placeholder")}
            onInput={(event) => setStore("draft", event.currentTarget.value)}
            onFocus={(event) => {
              setStore("editing", true)
              event.currentTarget.select()
            }}
            onBlur={() => setStore({ editing: false, draft: current() })}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return
              event.stopPropagation()
              event.currentTarget.blur()
            }}
          />
          <Show when={props.servers().length > 0}>
            <MenuV2 gutter={6} modal={false} placement="bottom-end">
              <MenuV2.Trigger
                type="button"
                title={language.t("session.preview.servers")}
                aria-label={language.t("session.preview.servers")}
              >
                <span class="codicon codicon-chevron-down" aria-hidden="true" />
              </MenuV2.Trigger>
              <MenuV2.Portal>
                <MenuV2.Content class="preview-server-menu">
                  <MenuV2.Group>
                    <MenuV2.GroupLabel>{language.t("session.preview.servers")}</MenuV2.GroupLabel>
                    <For each={props.servers()}>
                      {(server) => (
                        <MenuV2.Item onSelect={() => visit(server.url)}>
                          <span class="truncate" dir="ltr" title={server.url}>
                            {bare(server.url)}
                          </span>
                        </MenuV2.Item>
                      )}
                    </For>
                  </MenuV2.Group>
                </MenuV2.Content>
              </MenuV2.Portal>
            </MenuV2>
          </Show>
        </form>
        <PreviewAction
          icon="link-external"
          label={language.t("session.preview.openExternal")}
          disabled={!current()}
          click={() => platform.openExternal(current())}
        />
      </div>
      <div data-slot="preview-page" aria-busy={store.loading}>
        <Show
          when={current()}
          fallback={
            <div data-slot="preview-empty">
              <span class="codicon codicon-browser" aria-hidden="true" />
              <strong>{language.t("session.preview.empty")}</strong>
              <p>{language.t("session.preview.empty.description")}</p>
            </div>
          }
        >
          <iframe
            ref={frame}
            src={current()}
            title={language.t("session.tab.preview")}
            sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals"
            referrerpolicy="no-referrer"
            onLoad={settled}
            onError={settled}
          />
        </Show>
      </div>
    </div>
  )
}

function PreviewAction(props: { icon: string; label: string; disabled: boolean; click: () => void }) {
  return (
    <button type="button" title={props.label} aria-label={props.label} disabled={props.disabled} onClick={props.click}>
      <span class={"codicon codicon-" + props.icon} aria-hidden="true" />
    </button>
  )
}
