import { createEffect, createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import { Portal } from "solid-js/web"
import { Message } from "@trapgaint-ai/session-ui/message-part"
import { Markdown } from "@trapgaint-ai/session-ui/markdown"
import { Icon } from "@trapgaint-ai/ui/icon"
import { useLanguage } from "@/context/language"
import { useSync } from "@/context/sync"
import { useServerSync } from "@/context/server-sync"
import { sessionTitle } from "@/utils/session-title"
import type { Message as MessageType, Part as PartType } from "@trapgaint-ai/sdk/v2"
import "./dialog-session.css"

export type DialogSessionProps = {
  sessionID?: string
  open?: boolean
  onOpenChange?: (open: boolean) => void
}

export function DialogSession(props: DialogSessionProps) {
  const language = useLanguage()
  const sync = useSync()
  const serverSync = useServerSync()

  createResource(
    () => (props.open ? props.sessionID : undefined),
    (id) =>
      sync()
        .session.sync(id)
        .catch(() => {}),
  )

  createEffect(() => {
    if (!props.open || !props.sessionID) return
    serverSync().session.pin(props.sessionID)
    onCleanup(() => serverSync().session.unpin(props.sessionID!))
  })

  const info = createMemo(() => (props.sessionID ? sync().session.get(props.sessionID) : undefined))
  const title = createMemo(() => {
    const agent = info()?.agent
    if (agent) return agent.charAt(0).toUpperCase() + agent.slice(1)
    return "Agent"
  })
  const messages = createMemo<MessageType[]>(() => {
    if (!props.sessionID) return []
    return sync().data.message[props.sessionID] ?? []
  })
  const getParts = (messageID: string): PartType[] => sync().data.part[messageID] ?? []

  const isRunning = createMemo(() => {
    if (!props.sessionID) return false
    const status1 = serverSync().session.data.session_status[props.sessionID]?.type
    if (status1 && status1 !== "idle") return true
    const status2 = sync().data.session_status[props.sessionID]?.type
    if (status2 && status2 !== "idle") return true
    const msgList = messages()
    if (msgList.length === 0) return true
    const lastMsg = msgList.at(-1)
    if (lastMsg?.role === "user") return true
    return false
  })

  return (
    <Show when={props.open && props.sessionID}>
      <Portal>
        <aside data-component="dialog-session-panel">
          <div data-slot="dialog-session-header">
            <div data-slot="dialog-session-header-left">
              <button
                type="button"
                data-slot="dialog-session-btn"
                aria-label={language.t("ui.common.back")}
                onClick={() => props.onOpenChange?.(false)}
              >
                <Icon name="chevron-left" size="small" />
              </button>
              <span data-slot="dialog-session-title">{title()}</span>
            </div>
            <div data-slot="dialog-session-header-actions">
              <button
                type="button"
                data-slot="dialog-session-btn"
                aria-label={language.t("ui.common.close")}
                onClick={() => props.onOpenChange?.(false)}
              >
                <Icon name="close-small" size="small" />
              </button>
            </div>
          </div>
          <div data-slot="dialog-session-body">
            <For each={messages()}>
              {(message) => <DialogSessionMessage message={message} parts={getParts(message.id)} />}
            </For>
            <Show when={messages().length === 0}>
              <div data-slot="dialog-session-empty">{language.t("command.session.new")}</div>
            </Show>
            <Show when={isRunning()}>
              <div data-slot="dialog-session-spinner">
                <ClaudeSpinner />
              </div>
            </Show>
          </div>
        </aside>
      </Portal>
    </Show>
  )
}

function ClaudeSpinner() {
  const spokes = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330]
  return (
    <svg
      class="claude-spinner"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <g stroke="#d97757" stroke-width="2" stroke-linecap="round">
        <For each={spokes}>
          {(angle) => (
            <line
              x1="12"
              y1="3.5"
              x2="12"
              y2="8"
              transform={`rotate(${angle} 12 12)`}
            />
          )}
        </For>
      </g>
    </svg>
  )
}

function formatPromptMarkdown(rawText: string): string {
  if (!rawText) return ""
  const parts = rawText.split(/(```[\s\S]*?```|`[^`]*`|\[[^\]]*\]\([^\)]*\))/g)
  return parts
    .map((part, index) => {
      if (index % 2 === 1) return part

      const pathRegex =
        /(^|[\s(])((?:\/(?:Users|home|root|var|tmp|private|[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+)|\.\.?\/[a-zA-Z0-9_.-]+|(?:packages|src|app|lib|test|tests)\/[^\s"'>)]+|[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*\.[a-zA-Z0-9]{1,8})[^\s"'>)]*)/g

      return part.replace(pathRegex, (match, prefix, path) => {
        const trailing = /[.,:;!?]+$/.exec(path)
        const cleanPath = trailing ? path.slice(0, -trailing[0].length) : path
        const punct = trailing ? trailing[0] : ""
        if (!cleanPath) return match
        return `${prefix}\`${cleanPath}\`${punct}`
      })
    })
    .join("")
}

function DialogUserMessage(props: { message: MessageType; parts: PartType[] }) {
  const language = useLanguage()
  const [expanded, setExpanded] = createSignal(false)
  const [isOverflowing, setIsOverflowing] = createSignal(false)
  let contentRef: HTMLDivElement | undefined

  const textPart = createMemo(
    () => props.parts?.find((p) => p.type === "text" && !(p as any).synthetic) as any | undefined,
  )
  const text = createMemo(() => textPart()?.text || "")
  const formattedText = createMemo(() => formatPromptMarkdown(text()))

  createEffect(() => {
    formattedText()
    const el = contentRef
    if (!el) return

    const checkOverflow = () => {
      if (!contentRef) return
      setIsOverflowing(contentRef.scrollHeight > 200)
    }

    checkOverflow()
    requestAnimationFrame(checkOverflow)
    const timeout = setTimeout(checkOverflow, 120)
    const ro = new ResizeObserver(checkOverflow)
    ro.observe(el)

    onCleanup(() => {
      clearTimeout(timeout)
      ro.disconnect()
    })
  })

  return (
    <div data-component="dialog-user-prompt">
      <div data-slot="dialog-user-prompt-card">
        <div
          ref={contentRef}
          data-slot="dialog-user-prompt-content"
          data-overflow={isOverflowing() ? "true" : undefined}
          data-expanded={expanded() ? "true" : undefined}
        >
          <Markdown text={formattedText()} cacheKey={textPart()?.id} />
          <Show when={isOverflowing() && !expanded()}>
            <div data-slot="dialog-user-prompt-fade" />
          </Show>
        </div>
        <Show when={isOverflowing()}>
          <div data-slot="dialog-user-prompt-footer">
            <button
              type="button"
              data-slot="dialog-user-prompt-toggle"
              onClick={() => setExpanded(!expanded())}
            >
              {expanded() ? (language.t("ui.common.showLess") ?? "Show less") : language.t("ui.common.showMore")}
            </button>
          </div>
        </Show>
      </div>
    </div>
  )
}

function DialogSessionMessage(props: { message: MessageType; parts: PartType[] }) {
  if (props.message.role === "user")
    return <DialogUserMessage message={props.message} parts={props.parts} />

  const groups = createMemo(() => groupDialogParts(props.parts))
  return (
    <For each={groups()}>
      {(group) =>
        group.type === "tools" ? (
          <DialogToolRun message={props.message} parts={group.parts} />
        ) : (
          <Message message={props.message} parts={group.parts} useV2Actions={false} />
        )
      }
    </For>
  )
}

/* A subagent's calls are the same rows the transcript shows, just in a narrower
   column: stacked, bare, left-aligned on their own baseline. They used to sit in
   a bordered card under a "Commands N" header, which — because the panel groups
   only consecutive calls — repeated the header for every single call and framed
   one line of text per box. */
function DialogToolRun(props: { message: MessageType; parts: PartType[] }) {
  return (
    <div data-component="dialog-session-tool-run">
      <For each={props.parts}>{(part) => <Message message={props.message} parts={[part]} useV2Actions={false} />}</For>
    </div>
  )
}

type DialogPartGroup = { type: "tools"; parts: PartType[] } | { type: "parts"; parts: PartType[] }

function groupDialogParts(parts: PartType[]) {
  return parts.reduce<DialogPartGroup[]>((groups, part) => {
    const type = part.type === "tool" ? "tools" : "parts"
    const previous = groups.at(-1)
    if (previous?.type === type) {
      previous.parts.push(part)
      return groups
    }
    return [...groups, { type, parts: [part] } as DialogPartGroup]
  }, [])
}
