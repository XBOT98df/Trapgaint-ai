import { createEffect, For, Match, on, onCleanup, onMount, Show, Switch, type Accessor, type JSX } from "solid-js"
import { animate, type AnimationPlaybackControls } from "motion"
import { useI18n } from "@trapgaint-ai/ui/context/i18n"
import { toolPayload, toolText } from "./tool-payload"
import { createStore } from "solid-js/store"
import { Collapsible } from "@trapgaint-ai/ui/collapsible"
import type { IconProps } from "@trapgaint-ai/ui/icon"
import { TextShimmer } from "@trapgaint-ai/ui/text-shimmer"

export type TriggerTitle = {
  title: string
  titleClass?: string
  subtitle?: string
  subtitleClass?: string
  args?: string[]
  argsClass?: string
  action?: JSX.Element
}

const isTriggerTitle = (val: any): val is TriggerTitle => {
  return (
    typeof val === "object" && val !== null && "title" in val && (typeof Node === "undefined" || !(val instanceof Node))
  )
}

export interface BasicToolProps {
  icon: IconProps["name"]
  trigger: TriggerTitle | JSX.Element | ((open: Accessor<boolean>) => JSX.Element)
  children?: JSX.Element
  status?: string
  hideDetails?: boolean
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  forceOpen?: boolean
  allowOpenWhilePending?: boolean
  defer?: boolean
  locked?: boolean
  animated?: boolean
  onSizeChange?: () => void
  onSubtitleClick?: () => void
  onTriggerClick?: JSX.EventHandlerUnion<HTMLElement, MouseEvent>
  onTriggerKeyDown?: JSX.EventHandlerUnion<HTMLElement, KeyboardEvent>
  triggerHref?: string
  triggerAsLink?: boolean
  clickable?: boolean
}

const SPRING = { type: "spring" as const, visualDuration: 0.35, bounce: 0 }
const deferredMounts: Array<{ active: boolean; fn: () => void }> = []
let deferredFrame: number | undefined

function flushDeferredMounts() {
  while (deferredMounts.length > 0) {
    // Timeline tools are mounted top-to-bottom, but the viewport starts at the latest turn.
    // Pop from the end so heavy default-open bodies near the bottom become interactive first.
    const item = deferredMounts.pop()!
    if (item.active) {
      deferredFrame = deferredMounts.length > 0 ? requestAnimationFrame(flushDeferredMounts) : undefined
      item.fn()
      return
    }
  }
  deferredFrame = undefined
}

function scheduleDeferredFlush() {
  if (deferredFrame !== undefined) return
  deferredFrame = requestAnimationFrame(() => {
    deferredFrame = requestAnimationFrame(flushDeferredMounts)
  })
}

function scheduleDeferredMount(fn: () => void) {
  const item = { active: true, fn }
  deferredMounts.push(item)
  scheduleDeferredFlush()
  return () => {
    item.active = false
  }
}

function scheduleFrameMount(fn: () => void) {
  const frame = requestAnimationFrame(fn)
  return () => cancelAnimationFrame(frame)
}

export function BasicTool(props: BasicToolProps) {
  const [state, setState] = createStore({
    open: props.defaultOpen ?? false,
    ready: !props.defer && (props.defaultOpen ?? false),
  })
  const open = () => props.open ?? state.open
  const ready = () => state.ready
  const pending = () => props.status === "pending" || props.status === "running"
  const hasChildren = () => (props.defer ? "children" in props : props.children)
  const dynamicTrigger = typeof props.trigger === "function" ? props.trigger(open) : undefined

  let cancelReady: (() => void) | undefined
  /* A click is not a bulk mount: the reader is waiting on this one body, so it goes up in
     the same task instead of a frame later. Only the timeline's initial fill, and open
     states pushed in from outside, still queue behind a frame. */
  let openedByUser = false

  const cancel = () => {
    cancelReady?.()
    cancelReady = undefined
  }

  const scheduleReady = (initial = false) => {
    cancel()
    cancelReady = (initial ? scheduleDeferredMount : scheduleFrameMount)(() => {
      cancelReady = undefined
      if (!open()) return
      setState("ready", true)
    })
  }

  onCleanup(cancel)

  onMount(() => {
    if (!props.defer) return
    if (open()) {
      scheduleReady(true)
      return
    }

    // A collapsed deferred tool has finished its visible layout without mounting its
    // expensive body. Release any virtual-row placeholder so it does not preserve the
    // height of an expanded edit or write diff below the trigger.
    props.onSizeChange?.()
  })

  const setOpen = (value: boolean) => {
    if (props.open === undefined) setState("open", value)
    props.onOpenChange?.(value)
  }

  createEffect(() => {
    if (!props.forceOpen) return
    if (open()) return
    setOpen(true)
  })

  createEffect(
    on(
      open,
      (value) => {
        const immediate = openedByUser
        openedByUser = false
        if (!props.defer) return
        if (!value) {
          cancel()
          setState("ready", false)
          return
        }

        if (immediate) {
          cancel()
          setState("ready", true)
          return
        }

        scheduleReady()
      },
      { defer: true },
    ),
  )

  // Animated height for collapsible open/close
  let contentRef: HTMLDivElement | undefined
  let heightAnim: AnimationPlaybackControls | undefined
  let sizeFrame: number | undefined
  const initialOpen = open()
  const notifySize = () => {
    if (sizeFrame !== undefined) cancelAnimationFrame(sizeFrame)
    sizeFrame = requestAnimationFrame(() => {
      sizeFrame = undefined
      props.onSizeChange?.()
    })
  }

  createEffect(
    on(
      ready,
      () => notifySize(),
      { defer: true },
    ),
  )

  createEffect(
    on(
      open,
      (isOpen) => {
        if (props.animated === false || !contentRef) {
          notifySize()
          return
        }
        heightAnim?.stop()
        if (isOpen) {
          contentRef.style.overflow = "hidden"
          heightAnim = animate(contentRef, { height: "auto" }, SPRING)
          void heightAnim.finished.then(() => {
            if (!contentRef || !open()) return
            contentRef.style.overflow = "visible"
            contentRef.style.height = "auto"
            notifySize()
          })
        } else {
          contentRef.style.overflow = "hidden"
          heightAnim = animate(contentRef, { height: "0px" }, SPRING)
          void heightAnim.finished.then(() => {
            if (open()) return
            notifySize()
          })
        }
      },
      { defer: true },
    ),
  )

  onCleanup(() => {
    heightAnim?.stop()
    if (sizeFrame !== undefined) cancelAnimationFrame(sizeFrame)
  })

  const handleOpenChange = (value: boolean) => {
    if (props.hideDetails || !hasChildren()) return
    if (pending() && !props.allowOpenWhilePending) return
    if (props.locked && !value) return
    if (value) openedByUser = true
    setOpen(value)
  }

  const trigger = () => (
    <div
      data-component="tool-trigger"
      data-tool-status={props.status}
      data-clickable={props.clickable ? "true" : undefined}
      data-hide-details={props.hideDetails ? "true" : undefined}
    >
      <div data-slot="basic-tool-tool-trigger-content">
        <div data-slot="basic-tool-tool-info">
          <Switch>
            <Match when={dynamicTrigger !== undefined}>{dynamicTrigger}</Match>
            <Match when={isTriggerTitle(props.trigger) && props.trigger}>
              {(title) => (
                <div data-slot="basic-tool-tool-info-structured">
                  <div data-slot="basic-tool-tool-info-main">
                    <span
                      data-slot="basic-tool-tool-title"
                      classList={{
                        [title().titleClass ?? ""]: !!title().titleClass,
                      }}
                    >
                      <TextShimmer text={title().title} active={pending()} />
                    </span>
                    <Show when={!pending() || title().subtitle || title().args?.length}>
                      <Show when={title().subtitle}>
                        {(subtitle) => (
                          <span
                            data-slot="basic-tool-tool-subtitle"
                            classList={{
                              [title().subtitleClass ?? ""]: !!title().subtitleClass,
                              clickable: !!props.onSubtitleClick,
                            }}
                            onClick={(e) => {
                              if (props.onSubtitleClick) {
                                e.stopPropagation()
                                props.onSubtitleClick()
                              }
                            }}
                          >
                            {/* A call that is still running shimmers the whole line, verb and
                                target alike, a beat apart. Once it lands the target goes back
                                to plain text so it can ellipsize against the row. */}
                            <Show when={pending()} fallback={subtitle()}>
                              <TextShimmer text={subtitle()} active offset={1} />
                            </Show>
                          </span>
                        )}
                      </Show>
                      <Show when={title().args?.length}>
                        <For each={title().args}>
                          {(arg) => (
                            <span
                              data-slot="basic-tool-tool-arg"
                              classList={{
                                [title().argsClass ?? ""]: !!title().argsClass,
                              }}
                            >
                              {arg}
                            </span>
                          )}
                        </For>
                      </Show>
                    </Show>
                  </div>
                  <Show when={!pending() && title().action}>
                    <span data-slot="basic-tool-tool-action">{title().action}</span>
                  </Show>
                </div>
              )}
            </Match>
            <Match when={true}>{props.trigger as JSX.Element}</Match>
          </Switch>
        </div>
      </div>
      <Show when={hasChildren() && !props.hideDetails && !props.locked && (!pending() || props.allowOpenWhilePending)}>
        <Collapsible.Arrow />
      </Show>
    </div>
  )

  return (
    <Collapsible open={open()} onOpenChange={handleOpenChange} class="tool-collapsible" aria-busy={pending()}>
      <Show
        when={props.triggerAsLink || props.triggerHref}
        fallback={
          <Collapsible.Trigger
            disabled={
              props.hideDetails &&
              isTriggerTitle(props.trigger) &&
              !props.onSubtitleClick &&
              !props.onTriggerClick &&
              !props.trigger.action
            }
            data-hide-details={props.hideDetails ? "true" : undefined}
            onClick={props.onTriggerClick}
          >
            {trigger()}
          </Collapsible.Trigger>
        }
      >
        <Collapsible.Trigger
          as="a"
          href={props.triggerHref}
          role={!props.triggerHref && props.clickable ? "button" : undefined}
          tabIndex={!props.triggerHref && props.clickable ? 0 : undefined}
          data-hide-details={props.hideDetails ? "true" : undefined}
          onClick={props.onTriggerClick}
          onKeyDown={props.onTriggerKeyDown}
        >
          {trigger()}
        </Collapsible.Trigger>
      </Show>
      <Show when={props.animated !== false && hasChildren() && !props.hideDetails}>
        <div
          ref={contentRef}
          data-slot="collapsible-content"
          data-animated
          inert={!open()}
          style={{
            height: initialOpen ? "auto" : "0px",
            overflow: initialOpen ? "visible" : "hidden",
          }}
        >
          <Show when={!props.defer || ready()}>{props.children}</Show>
        </div>
      </Show>
      <Show when={props.animated === false && hasChildren() && !props.hideDetails}>
        <Collapsible.Content>
          <Show when={!props.defer || ready()}>{props.children}</Show>
        </Collapsible.Content>
      </Show>
    </Collapsible>
  )
}

function label(input: Record<string, unknown> | undefined) {
  const keys = ["description", "query", "url", "filePath", "path", "pattern", "name"]
  return keys.map((key) => input?.[key]).find((value): value is string => typeof value === "string" && value.length > 0)
}

function args(input: Record<string, unknown> | undefined) {
  if (!input) return []
  const skip = new Set(["description", "query", "url", "filePath", "path", "pattern", "name"])
  return Object.entries(input)
    .filter(([key]) => !skip.has(key))
    .flatMap(([key, value]) => {
      if (typeof value === "string") return [`${key}=${value}`]
      if (typeof value === "number") return [`${key}=${value}`]
      if (typeof value === "boolean") return [`${key}=${value}`]
      return []
    })
    .slice(0, 3)
}

/**
 * The plain-text body of a tool card: scrollable, selectable, and mono at the card's
 * own 12/17. Tools whose output is a transcript rather than prose use this instead of
 * `Markdown`, which would eat backticks, asterisks and leading `#` in server output.
 */
export function ToolOutput(props: { text: string; input?: string; empty?: string }) {
  const i18n = useI18n()
  // The empty note stands in for the result, so it only appears when there is no result.
  const note = () => (props.text ? undefined : props.empty)
  return (
    <div
      data-component="tool-output"
      data-scrollable
      tabIndex={0}
      role="region"
      aria-label={i18n.t("ui.scrollView.ariaLabel")}
    >
      <Show when={props.input}>
        <pre data-slot="tool-output-pre" data-variant="input">
          {props.input}
        </pre>
      </Show>
      <Show when={props.text}>
        <pre data-slot="tool-output-pre">{props.text}</pre>
      </Show>
      <Show when={note()}>
        <pre data-slot="tool-output-pre" data-variant="empty">
          {note()}
        </pre>
      </Show>
    </div>
  )
}

/**
 * The fallback row for any tool without a renderer of its own — every MCP server tool,
 * every plugin tool, and anything new before its card is written. It used to render the
 * trigger alone, which meant a server's answer was in the transcript the model saw and
 * nowhere on screen; now the card opens onto the arguments it was called with and the
 * result it came back with.
 *
 * The id is shown verbatim. MCP ids arrive as `sanitize(server)_sanitize(tool)` with the
 * separator indistinguishable from an underscore in either half, so splitting them into
 * "server" and "tool" would guess wrong on names that contain one.
 */
export function GenericTool(props: {
  tool: string
  status?: string
  hideDetails?: boolean
  input?: Record<string, unknown>
  output?: string
  metadata?: Record<string, unknown>
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const i18n = useI18n()
  const pending = () => props.status === "pending" || props.status === "running"
  const sent = () => toolPayload(props.input)
  const output = () => toolText(props.output, props.metadata?.output)
  // A `<Show>` in the children slot is still a value, so BasicTool would draw the
  // disclosure arrow over an empty body. Handing it `undefined` instead is what keeps
  // a still-running call with no arguments to show from opening onto nothing.
  const body = () => {
    const [input, text] = [sent(), output()]
    if (!input && !text && pending()) return undefined
    return (
      <ToolOutput
        text={text}
        input={input || undefined}
        empty={pending() ? undefined : i18n.t("ui.basicTool.noOutput")}
      />
    )
  }

  return (
    <BasicTool
      icon="mcp"
      status={props.status}
      defaultOpen={props.defaultOpen}
      open={props.open}
      onOpenChange={props.onOpenChange}
      trigger={{
        title: i18n.t("ui.basicTool.called", { tool: props.tool }),
        subtitle: label(props.input),
        args: args(props.input),
      }}
      hideDetails={props.hideDetails}
      children={body()}
    />
  )
}
