/**
 * The localhost preview: the app the agent just started, framed next to the transcript.
 *
 * The addresses come from what the session's own commands printed (see `preview-server`),
 * so this panel has nothing to poll — it follows the newest server until the user types
 * an address of their own, and then stays where they put it.
 *
 * The chrome is deliberately not a browser toolbar: one address line, the picker for the
 * servers the session has started, and reload/open-externally next to it. There is no
 * back/forward, because a cross-origin frame's history is not ours to walk — reassigning
 * `src` is the only navigation we get.
 *
 * When this runs as a window rather than a tab, the window's own buttons (close) are passed
 * in as `actions` and ride along in this same row, so the card has one bar instead of two.
 */
import { For, Show, batch, createEffect, createMemo, on, onCleanup, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { Icon } from "@trapgaint-ai/ui/icon"
import { Icon as IconV2 } from "@trapgaint-ai/ui/v2/icon"
import { IconButtonV2 } from "@trapgaint-ai/ui/v2/icon-button-v2"
import { MenuV2 } from "@trapgaint-ai/ui/v2/menu-v2"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { previewUrlAllowed, type PreviewServer } from "./preview-server"

/** `http://` is noise in a panel this narrow, so it only shows while the address is edited. */
const bare = (value: string) => value.replace(/^https?:\/\//, "")

/** How long a load may stay unreported before the pulse gives up on it. */
const SETTLE = 15_000

export function SessionPreviewTab(props: { servers: () => PreviewServer[]; actions?: JSX.Element }) {
  const language = useLanguage()
  const platform = usePlatform()

  const [store, setStore] = createStore({
    /** Where the frame has been sent. */
    url: "",
    /** What the address line shows, which differs from the frame while being edited. */
    draft: "",
    editing: false,
    /** The user chose this address, so a newly detected server must not steal the frame. */
    pinned: false,
    loading: false,
  })

  let frame: HTMLIFrameElement | undefined
  let field: HTMLInputElement | undefined

  /* The pulse is meant to say "a load is in flight", so something has to end it even when
     the frame never reports back. A frame's navigation fires no `error` event, and a server
     that accepts the connection and then goes quiet fires no `load` either, so on its own
     the bar would pulse over a dead address for as long as the panel stayed open. */
  let settle: ReturnType<typeof setTimeout> | undefined
  const settled = () => {
    clearTimeout(settle)
    settle = undefined
    setStore("loading", false)
  }
  onCleanup(() => clearTimeout(settle))

  const newest = createMemo(() => props.servers()[0]?.url)
  const invalid = createMemo(() => !!store.draft.trim() && !previewUrlAllowed(store.draft))
  const shown = createMemo(() => (store.editing ? store.draft : bare(store.draft)))

  /* Reassigning `src` is the only load we can trigger: a cross-origin frame's own
     `location` is off limits. */
  const load = (next: string) => {
    clearTimeout(settle)
    settle = setTimeout(settled, SETTLE)
    setStore("loading", true)
    if (frame) frame.src = next
  }

  const go = (value: string) => {
    const next = previewUrlAllowed(value)
    if (!next) return
    batch(() => {
      setStore({ url: next, draft: next })
      load(next)
    })
  }

  /* Follow the session until the user takes the wheel. */
  createEffect(
    on(newest, (value) => {
      if (!value || store.pinned || value === store.url) return
      go(value)
    }),
  )

  const submit = (event: Event) => {
    event.preventDefault()
    if (!previewUrlAllowed(store.draft)) return
    setStore("pinned", true)
    go(store.draft)
    field?.blur()
  }

  const pick = (server: PreviewServer) => {
    setStore("pinned", true)
    go(server.url)
  }

  const reload = () => {
    if (store.url) load(store.url)
  }

  const openExternal = () => {
    if (store.url) platform.openExternal(store.url)
  }

  return (
    <div class="relative size-full min-h-0 overflow-hidden">
      <div class="relative size-full min-h-0">
        <Show when={store.loading}>
          <div
            class="pointer-events-none absolute inset-x-0 top-0 z-30 h-0.5 animate-pulse bg-v2-background-bg-accent"
            aria-hidden
          />
        </Show>
        <Show
          when={store.url}
          fallback={
            /* Nothing to frame yet, so the body reads as a blank canvas waiting for one.
               The surface is the theme's own base: a literal colour here would be a black
               hole in the light theme. */
            <div class="flex h-full flex-col items-center justify-center gap-3 bg-v2-background-bg-base px-8 pb-8 text-center select-none">
              <img
                src="/assets/organic-website-layout-editor-window-with-image-placeholder-and-mouse-cursor.png"
                alt=""
                class="w-36 h-36 object-contain mb-1"
              />
              <div class="text-14-regular text-v2-text-text-base">{language.t("session.preview.empty")}</div>
              <div class="max-w-64 text-12-regular text-v2-text-text-muted">
                {language.t("session.preview.empty.description")}
              </div>
            </div>
          }
        >
          {(current) => (
            <iframe
              ref={frame}
              src={current()}
              class="block size-full border-0 bg-white"
              title={language.t("session.tab.preview")}
              /* The framed app is the user's own dev server, but it is still a foreign
                 origin: keep it out of the renderer's privileges. */
              sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-modals"
              referrerpolicy="no-referrer"
              onLoad={settled}
              onError={settled}
            />
          )}
        </Show>
      </div>

      <div class="pointer-events-none absolute inset-x-0 top-0 z-20 flex h-11 items-center px-2.5 pt-1.5">
        <div class="pointer-events-auto flex h-8 w-full min-w-0 items-center gap-1 rounded-full border-[0.55px] border-v2-border-border-base bg-white/70 dark:bg-black/50 backdrop-blur-md pl-3 pr-1 transition-colors focus-within:border-v2-border-border-strong">
          <form class="flex h-full min-w-0 flex-1 items-center" onSubmit={submit}>
            <input
              ref={field}
              class="h-full min-w-0 flex-1 truncate border-0 bg-transparent px-1 text-12-regular outline-none placeholder:text-v2-text-text-faint"
              classList={{
                "text-v2-state-fg-danger": invalid(),
                "text-v2-text-text-muted": !invalid() && !store.editing,
                "text-v2-text-text-base": !invalid() && store.editing,
              }}
              value={shown()}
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
              /* Leaving the line without committing would otherwise show an address the
                 frame is not on. */
              onBlur={() => setStore({ editing: false, draft: store.url })}
              onKeyDown={(event) => {
                if (event.key !== "Escape") return
                event.currentTarget.blur()
              }}
            />
            <Show when={props.servers().length > 0}>
              <MenuV2 gutter={6} modal={false} placement="bottom-end">
                <MenuV2.Trigger
                  type="button"
                  class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-v2-text-text-muted outline-none transition-colors hover:bg-black/10 dark:hover:bg-white/[0.08] hover:text-v2-text-text-base"
                  aria-label={language.t("session.preview.servers")}
                >
                  <Icon name="chevron-down" size="small" />
                </MenuV2.Trigger>
                <MenuV2.Portal>
                  <MenuV2.Content>
                    <MenuV2.Group>
                      <MenuV2.GroupLabel>{language.t("session.preview.servers")}</MenuV2.GroupLabel>
                      <For each={props.servers()}>
                        {(server) => <MenuV2.Item onSelect={() => pick(server)}>{bare(server.url)}</MenuV2.Item>}
                      </For>
                    </MenuV2.Group>
                  </MenuV2.Content>
                </MenuV2.Portal>
              </MenuV2>
            </Show>
          </form>

          <div class="flex shrink-0 items-center gap-0.5">
            <IconButtonV2
              variant="ghost-muted"
              size="small"
              type="button"
              disabled={!store.url}
              icon={<IconV2 name="reset" size="small" />}
              aria-label={language.t("session.preview.reload")}
              onClick={reload}
            />
            {props.actions}
          </div>
        </div>
      </div>
    </div>
  )
}
