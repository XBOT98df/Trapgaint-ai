import { createMemo, createSignal, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import type { AssistantMessage, ReasoningPart } from "@trapgaint-ai/sdk/v2"
import { useData } from "@trapgaint-ai/session-ui/context"
import { formatDurationSeconds, PacedMarkdown } from "@trapgaint-ai/session-ui/message-part"
import { reasoningSummary } from "@trapgaint-ai/session-ui/message-part-text"
import { useI18n } from "@trapgaint-ai/ui/context/i18n"
import { createAutoScroll } from "@trapgaint-ai/ui/hooks"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { useServerSDK } from "@/context/server-sdk"
import { Persist, persisted } from "@/utils/persist"
import { getRelativeTime } from "@/utils/time"
import { ReadReplyAction } from "./reply-reader"
import "@vscode/codicons/dist/codicon.css"
import "./chat-thought.css"

export function WorkbenchThought(props: { part: ReasoningPart; finished: boolean }) {
  const data = useData()
  const language = useLanguage()
  const i18n = useI18n()
  const [open, setOpen] = createSignal(false)
  const streaming = () => !props.finished && typeof props.part.time?.end !== "number"
  const summary = createMemo(() =>
    reasoningSummary(data.store.part_text_accum_delta?.[props.part.id] ?? props.part.text, streaming()),
  )
  const liveLabel = () => summary().heading || language.t("ui.sessionTurn.status.thinking")
  const label = createMemo(() => {
    const time = props.part.time
    if (typeof time?.end !== "number" || typeof time.start !== "number" || time.end - time.start < 1000)
      return language.t("workbench.chat.thought")
    return language.t("workbench.chat.thoughtFor", {
      duration: formatDurationSeconds(
        i18n,
        new Intl.NumberFormat(language.intl()),
        Math.floor((time.end - time.start) / 1000),
      ),
    })
  })
  return (
    <div class="wb-chat-thought" data-timeline-part-id={props.part.id}>
      <Show
        when={streaming()}
        fallback={
          <Show when={summary().body} fallback={<span title={summary().heading}>{label()}</span>}>
            <details onToggle={(event) => setOpen(event.currentTarget.open)}>
              <summary title={summary().heading}>
                {label()} <span class="codicon codicon-chevron-right" aria-hidden="true" />
              </summary>
              <Show when={open()}>
                <div
                  class="wb-chat-thought-preview"
                  data-scrollable
                  role="region"
                  aria-label={summary().heading || label()}
                  tabIndex={0}
                >
                  <PacedMarkdown text={summary().body} cacheKey={props.part.id} streaming={false} />
                </div>
              </Show>
            </details>
          </Show>
        }
      >
        <Show when={summary().heading || !summary().body}>
          <div class="wb-chat-thought-heading">{liveLabel()}</div>
        </Show>
        <Show when={summary().body}>
          <LiveThoughtPreview text={summary().body} id={props.part.id} label={liveLabel()} />
        </Show>
      </Show>
    </div>
  )
}

function LiveThoughtPreview(props: { text: string; id: string; label: string }) {
  const scroll = createAutoScroll({ working: () => true })
  return (
    <div
      class="wb-chat-thought-preview"
      data-scrollable
      role="region"
      aria-label={props.label}
      tabIndex={0}
      ref={scroll.scrollRef}
      onScroll={scroll.handleScroll}
    >
      <div ref={scroll.contentRef}>
        <PacedMarkdown text={props.text} cacheKey={props.id} streaming />
      </div>
    </div>
  )
}

export function WorkbenchReplyActions(props: { message: AssistantMessage }) {
  const language = useLanguage()
  const platform = usePlatform()
  const command = useCommand()
  const sdk = useSDK()
  const server = useServerSDK()
  const [state, setState] = persisted(
    Persist.serverSession(server().scope, sdk().directory, props.message.sessionID, `reply:${props.message.id}`),
    createStore({ rating: undefined as "helpful" | "unhelpful" | undefined }),
  )
  const completed = createMemo(() => {
    const time = props.message.time.completed
    if (typeof time === "number") return new Date(time)
  })
  return (
    <>
      <Show when={platform.os === "android" && completed()}>
        <ReadReplyAction message={props.message} />
      </Show>
      <For each={["helpful", "unhelpful"] as const}>
        {(rating) => (
          <button
            type="button"
            aria-pressed={state.rating === rating}
            aria-label={language.t(`workbench.chat.${rating}`)}
            title={language.t(`workbench.chat.${rating}`)}
            onClick={() => setState("rating", (previous) => (previous === rating ? undefined : rating))}
          >
            <span
              class={`codicon codicon-thumbs${rating === "helpful" ? "up" : "down"}${state.rating === rating ? "-filled" : ""}`}
              aria-hidden="true"
            />
          </button>
        )}
      </For>
      <button
        type="button"
        title={language.t("command.session.fork")}
        aria-label={language.t("command.session.fork")}
        onClick={() => command.trigger("session.fork")}
      >
        <span class="codicon codicon-repo-forked" aria-hidden="true" />
      </button>
      <Show when={completed()}>
        {(date) => (
          <time dateTime={date().toISOString()} title={date().toLocaleString(language.intl())}>
            {getRelativeTime(date().toISOString(), language.t)}
          </time>
        )}
      </Show>
    </>
  )
}
