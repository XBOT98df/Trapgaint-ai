import { HoverCard } from "@kobalte/core/hover-card"
import { createMemo, createSignal, createUniqueId, For, Show } from "solid-js"
import { useI18n } from "@trapgaint-ai/ui/context/i18n"
import { Icon } from "@trapgaint-ai/ui/icon"
import { TextShimmer } from "@trapgaint-ai/ui/text-shimmer"
import type { ToolProps } from "./message-part"
import { searchResults, webUrl } from "./web-results"

export function WebTool(props: ToolProps) {
  const i18n = useI18n()
  const id = createUniqueId()
  const search = () => props.tool === "websearch"
  const pending = () => props.status === "pending" || props.status === "running"
  const disabled = () => pending() || !!props.hideDetails
  const action = createMemo(() => {
    if (search()) return i18n.t(pending() ? "ui.tool.websearch.running" : "ui.tool.websearch.completed")
    return i18n.t(pending() ? "ui.tool.webfetch.running" : "ui.tool.webfetch.completed")
  })
  const detail = createMemo(() => {
    const value = search() ? props.input.query : props.input.url
    return typeof value === "string" ? value : ""
  })
  const [open, setOpen] = createSignal(false)
  let trigger: HTMLButtonElement | undefined
  let card: HTMLDivElement | undefined

  return (
    <HoverCard
      open={open() && !disabled()}
      onOpenChange={(value) => {
        // Inside a group, previews open only on explicit activation.
        if (value && trigger?.closest('[data-slot="context-tool-group-item"]')) return
        // Tabbing through the transcript shouldn't load a third-party website.
        if (!value || search() || trigger?.matches(":hover")) setOpen(value)
      }}
      placement="bottom-start"
      gutter={8}
      openDelay={250}
      closeDelay={100}
      overflowPadding={8}
      hideWhenDetached
    >
      <HoverCard.Trigger
        as="button"
        type="button"
        role="button"
        ref={trigger}
        data-component="web-tool"
        aria-busy={pending()}
        aria-expanded={open() && !disabled()}
        aria-controls={open() ? id : undefined}
        aria-haspopup="dialog"
        disabled={disabled()}
        tabIndex={disabled() ? -1 : 0}
        onClick={(event: MouseEvent) => {
          if (disabled()) return
          setOpen(true)
          if (event.detail === 0) queueMicrotask(() => card?.focus({ preventScroll: true }))
        }}
      >
        <TextShimmer text={action()} active={pending()} />
        <Show when={detail()}>
          <span data-slot="web-tool-detail">{detail()}</span>
        </Show>
      </HoverCard.Trigger>
      <HoverCard.Portal>
        <HoverCard.Content
          id={id}
          ref={card}
          data-component="web-tool-preview"
          data-tool={props.tool}
          role="dialog"
          aria-label={action()}
          tabIndex={-1}
          on:keydown={(event: KeyboardEvent) => {
            if (event.key !== "Escape") return
            event.preventDefault()
            event.stopPropagation()
            trigger?.focus({ preventScroll: true })
            setOpen(false)
          }}
          onFocusOut={(event: FocusEvent) => {
            const next = event.relatedTarget
            if (next === trigger || (next instanceof Node && card?.contains(next))) return
            setOpen(false)
          }}
        >
          <Show when={search()} fallback={<FetchedPage url={detail()} />}>
            <For
              each={searchResults(props.output ?? "")}
              fallback={<span data-slot="web-tool-empty">{i18n.t("ui.tool.websearch.empty")}</span>}
            >
              {(item) => (
                <WebLink
                  url={item.url}
                  primary={item.title || item.url.href}
                  secondary={item.title && item.url.hostname}
                />
              )}
            </For>
          </Show>
        </HoverCard.Content>
      </HoverCard.Portal>
    </HoverCard>
  )
}

function FetchedPage(props: { url: string }) {
  const i18n = useI18n()
  const [loaded, setLoaded] = createSignal(false)
  return (
    <Show when={webUrl(props.url)} keyed fallback={<span data-slot="web-tool-empty">{i18n.t("ui.list.empty")}</span>}>
      {(url) => (
        <>
          <WebLink url={url} primary={url.host} secondary={url.pathname === "/" ? "" : url.pathname} external />
          <Show when={url.protocol === "https:"}>
            <div data-slot="web-tool-site" aria-busy={!loaded()}>
              <Show when={!loaded()}>
                <TextShimmer text={i18n.t("ui.list.loading")} />
              </Show>
              <iframe
                title={i18n.t("ui.tool.webfetch.preview", { host: url.host })}
                sandbox="allow-scripts"
                credentialless
                referrerpolicy="no-referrer"
                src={url.href}
                onLoad={() => setLoaded(true)}
              />
            </div>
          </Show>
        </>
      )}
    </Show>
  )
}

function WebLink(props: { url: URL; primary: string; secondary: string; external?: boolean }) {
  return (
    <a data-slot="web-tool-link" href={props.url.href} target="_blank" rel="noopener noreferrer">
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="7" />
        <ellipse cx="8" cy="8" rx="3" ry="7" />
        <path d="M1 8h14" />
      </svg>
      <span>{props.primary}</span>
      <Show when={props.secondary}>
        <span data-slot="web-tool-secondary">{props.secondary}</span>
      </Show>
      <Show when={props.external}>
        <Icon name="square-arrow-top-right" size="small" />
      </Show>
    </a>
  )
}
