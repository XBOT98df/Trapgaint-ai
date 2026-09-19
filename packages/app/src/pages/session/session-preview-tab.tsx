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

export function SessionPreviewTab(props: {
  servers: () => PreviewServer[]
  actions?: JSX.Element
  /** Hand a captured PNG of the framed page to the caller (e.g. attach it to the composer). */
  onScreenshot?: (file: File) => void
}) {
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
    /**
     * Whether a server actually answers at `url`. `null` while the probe is in flight — the
     * frame is held back until then so a stale address restored across app restarts never
     * flashes a dead (white) page. `true` when the shell cannot probe (web), so behaviour is
     * unchanged there.
     */
    reachable: true as boolean | null,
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
  /* Only frame an address once it is known live; a dead or still-checking one shows a
     placeholder instead of a blank white page. */
  const framed = createMemo(() => (store.url && store.reachable === true ? store.url : ""))
  const checking = createMemo(() => !!store.url && store.reachable === null)

  /* Reassigning `src` is the only load we can trigger: a cross-origin frame's own
     `location` is off limits. */
  const load = (next: string) => {
    clearTimeout(settle)
    settle = setTimeout(settled, SETTLE)
    setStore("loading", true)
    if (frame) frame.src = next
  }

  /* Hold the frame back until the address is confirmed live. Without a probe (web) the frame
     loads as before. `null` means "still checking", so a dead server is never framed even for
     the moment before the probe answers — which is what left a white page on reopen. */
  const checkReachable = (url: string) => {
    if (!platform.probePreview) {
      setStore("reachable", true)
      return
    }
    setStore("reachable", null)
    platform
      .probePreview(url)
      .catch(() => false)
      .then((ok) => {
        /* A newer navigation may have replaced the address while the probe was in flight. */
        if (store.url !== url) return
        setStore("reachable", ok)
        /* A live server clears the pulse from the frame's own `load`; a dead one never
           frames, so end the pulse here instead of leaving it running to the settle timeout. */
        if (!ok) settled()
      })
  }

  const go = (value: string) => {
    const next = previewUrlAllowed(value)
    if (!next) return
    batch(() => {
      setStore({ url: next, draft: next })
      load(next)
    })
    checkReachable(next)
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
    if (!store.url) return
    load(store.url)
    /* Re-probe: the server the user is reloading may have just come back up. */
    checkReachable(store.url)
  }

  const openExternal = () => {
    if (store.url) platform.openExternal(store.url)
  }

  /* The frame is a foreign origin, so the renderer cannot read its pixels. The desktop shell
     captures the window region the frame occupies from the compositor instead, which is
     cross-origin safe, and hands back a PNG the caller attaches to the composer. */
  const canScreenshot = () => !!store.url && typeof platform.capturePreview === "function"
  const screenshot = async () => {
    if (!frame || !platform.capturePreview) return
    const rect = frame.getBoundingClientRect()
    if (rect.width < 1 || rect.height < 1) return
    const file = await platform
      .capturePreview({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })
      .catch(() => null)
    if (file) props.onScreenshot?.(file)
  }

  return (
    <div class="relative size-full min-h-0 overflow-hidden">
      <div class="relative size-full min-h-0">
        <Show
          when={framed()}
          fallback={
            /* Nothing to frame: either no server yet, one still being probed, or a stale
               address nothing answers. The surface is the theme's own base, never a literal
               colour, so it is not a black hole in the light theme — and never the white a
               dead iframe would paint. */
            <Show
              when={!checking()}
              fallback={<div class="h-full w-full bg-v2-background-bg-base" aria-hidden />}
            >
              <div class="flex h-full flex-col items-center justify-center gap-3 bg-v2-background-bg-base px-8 pb-8 text-center select-none">
                {/* Uses currentColor so the one icon reads on both the dark and light base. */}
                <svg class="w-24 h-24 mb-1 text-v2-text-text-faint" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <linearGradient
                    id="oc-preview-cloud-a"
                    x1="4.697"
                    x2="19.095"
                    y1="6.993"
                    y2="21.391"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
                    <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
                  </linearGradient>
                  <path
                    fill="url(#oc-preview-cloud-a)"
                    d="M19.483,8.192C18.345,5.161,15.429,3,12,3c-4.112,0-7.496,3.104-7.945,7.095C1.746,10.538,0,12.562,0,15c0,2.761,2.239,5,5,5h13c3.314,0,6-2.686,6-6C24,11.199,22.078,8.854,19.483,8.192z"
                  />
                  <linearGradient
                    id="oc-preview-cloud-b"
                    x1="4.697"
                    x2="19.095"
                    y1="6.993"
                    y2="21.391"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
                    <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
                    <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
                  </linearGradient>
                  <path
                    fill="url(#oc-preview-cloud-b)"
                    d="M12,3.5c3.103,0,5.922,1.956,7.015,4.868l0.092,0.244l0.253,0.064c2.438,0.621,4.14,2.81,4.14,5.323c0,3.033-2.467,5.5-5.5,5.5H5c-2.481,0-4.5-2.019-4.5-4.5c0-2.152,1.535-4.008,3.649-4.414l0.361-0.069l0.041-0.366C4.979,6.359,8.181,3.5,12,3.5 M12,3c-4.112,0-7.496,3.104-7.945,7.095C1.746,10.538,0,12.562,0,15c0,2.761,2.239,5,5,5h13c3.314,0,6-2.686,6-6c0-2.801-1.922-5.146-4.517-5.808C18.345,5.161,15.429,3,12,3L12,3z"
                  />
                  <linearGradient
                    id="oc-preview-cloud-c"
                    x1="8.439"
                    x2="10.561"
                    y1="8.439"
                    y2="10.561"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
                    <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
                    <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
                  </linearGradient>
                  <circle cx="9.5" cy="9.5" r="1.5" fill="url(#oc-preview-cloud-c)" />
                  <linearGradient
                    id="oc-preview-cloud-d"
                    x1="13.439"
                    x2="15.561"
                    y1="8.439"
                    y2="10.561"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
                    <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
                    <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
                  </linearGradient>
                  <circle cx="14.5" cy="9.5" r="1.5" fill="url(#oc-preview-cloud-d)" />
                  <linearGradient
                    id="oc-preview-cloud-e"
                    x1="8.841"
                    x2="15.154"
                    y1="12.842"
                    y2="19.155"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
                    <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
                    <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
                  </linearGradient>
                  <path
                    fill="url(#oc-preview-cloud-e)"
                    d="M16.895,17c-0.253,0-0.507-0.096-0.702-0.288C15.072,15.608,13.581,15,11.997,15c-1.583,0-3.073,0.607-4.194,1.71c-0.395,0.386-1.028,0.381-1.415-0.012C6.001,16.304,6.006,15.67,6.4,15.283C7.898,13.811,9.886,13,11.997,13c2.113,0,4.102,0.813,5.6,2.288c0.394,0.387,0.398,1.021,0.011,1.414C17.412,16.9,17.153,17,16.895,17z"
                  />
                </svg>
                <div class="text-14-regular text-v2-text-text-base">
                  {store.url ? language.t("session.preview.unreachable") : language.t("session.preview.empty")}
                </div>
                <div class="max-w-64 text-12-regular text-v2-text-text-muted">
                  {store.url
                    ? language.t("session.preview.unreachable.description")
                    : language.t("session.preview.empty.description")}
                </div>
              </div>
            </Show>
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
            <Show when={canScreenshot()}>
              <IconButtonV2
                variant="ghost-muted"
                size="small"
                type="button"
                disabled={!store.url}
                icon={
                  /* currentColor so the camera reads on both the dark and light toolbar. */
                  <svg class="size-4" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <linearGradient
                      id="oc-preview-cam-a"
                      x1="3.879"
                      x2="20.121"
                      y1="3.879"
                      y2="20.121"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
                      <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
                    </linearGradient>
                    <path
                      fill="url(#oc-preview-cam-a)"
                      d="M18,21H6c-1.657,0-3-1.343-3-3V6c0-1.657,1.343-3,3-3h12c1.657,0,3,1.343,3,3v12 C21,19.657,19.657,21,18,21z"
                    />
                    <linearGradient
                      id="oc-preview-cam-b"
                      x1="3.879"
                      x2="20.121"
                      y1="3.879"
                      y2="20.121"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
                      <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
                      <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
                    </linearGradient>
                    <path
                      fill="url(#oc-preview-cam-b)"
                      d="M18,3.5c1.379,0,2.5,1.122,2.5,2.5v12 c0,1.378-1.121,2.5-2.5,2.5H6c-1.379,0-2.5-1.122-2.5-2.5V6c0-1.378,1.121-2.5,2.5-2.5H18 M18,3H6C4.343,3,3,4.343,3,6v12 c0,1.657,1.343,3,3,3h12c1.657,0,3-1.343,3-3V6C21,4.343,19.657,3,18,3L18,3z"
                    />
                    <linearGradient
                      id="oc-preview-cam-c"
                      x1="6.939"
                      x2="17.061"
                      y1="6.939"
                      y2="17.061"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
                      <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
                      <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
                    </linearGradient>
                    <path
                      fill="url(#oc-preview-cam-c)"
                      d="M16.5,7h-1.625c-0.393,0-0.764-0.185-1-0.5s-0.607-0.5-1-0.5h-1.75c-0.393,0-0.764,0.185-1,0.5S9.518,7,9.125,7H7.5C6.672,7,6,7.672,6,8.5v7C6,16.328,6.672,17,7.5,17h9c0.828,0,1.5-0.672,1.5-1.5v-7C18,7.672,17.328,7,16.5,7z M12,15c-1.657,0-3-1.343-3-3c0-1.657,1.343-3,3-3s3,1.343,3,3C15,13.657,13.657,15,12,15z M16.5,9C16.224,9,16,8.776,16,8.5C16,8.224,16.224,8,16.5,8S17,8.224,17,8.5C17,8.776,16.776,9,16.5,9z"
                    />
                  </svg>
                }
                aria-label={language.t("session.preview.screenshot")}
                onClick={screenshot}
              />
            </Show>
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
