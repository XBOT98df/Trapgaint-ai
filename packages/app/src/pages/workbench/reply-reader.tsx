import type { AssistantMessage } from "@trapgaint-ai/sdk/v2"
import { useData } from "@trapgaint-ai/session-ui/context"
import { Markdown } from "@trapgaint-ai/session-ui/markdown"
import { writeClipboard } from "@trapgaint-ai/session-ui/message-part"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { Dialog, DialogHeader, DialogTitle } from "@trapgaint-ai/ui/v2/dialog-v2"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createResource, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { readablePart, replySections } from "./reply-text"

export function ReadReplyAction(props: { message: AssistantMessage }) {
  const data = useData()
  const dialog = useDialog()
  const language = useLanguage()
  const parts = () => data.store.part[props.message.id] ?? []

  function open(trigger: HTMLButtonElement) {
    const source = data.store.session_message?.[props.message.sessionID]?.find((item) => item.id === props.message.id)
    const sections = replySections(parts(), source, data.store.part_text_accum_delta)
    if (!sections.length) return
    const closing = new AbortController()
    void dialog.show(
      () => <ReplyReader sections={sections} closing={closing.signal} trigger={trigger} />,
      () => closing.abort(),
    )
  }

  return (
    <Show when={parts().some((part) => readablePart(part, data.store.part_text_accum_delta))}>
      <button type="button" class="wb-phone-read-reply" onClick={(event) => open(event.currentTarget)}>
        <WorkbenchIcon name="docs" />
        {language.t("workbench.reader.open")}
      </button>
    </Show>
  )
}

function ReplyReader(props: {
  sections: ReturnType<typeof replySections>
  closing: AbortSignal
  trigger: HTMLButtonElement
}) {
  const dialog = useDialog()
  const language = useLanguage()
  const speech = usePlatform().readAloud
  const [available] = createResource(() => speech?.available().catch(() => false) ?? false)
  const [state, setState] = createStore({
    copied: false,
    error: undefined as "workbench.reader.copyFailed" | "workbench.reader.speechFailed" | undefined,
    reading: undefined as symbol | undefined,
  })
  let article: HTMLElement | undefined
  const markdown = () => props.sections.map((section) => section.text).join("\n\n")

  async function copy() {
    const copied = await writeClipboard(markdown()).catch(() => false)
    setState({ copied, error: copied ? undefined : "workbench.reader.copyFailed" })
  }

  function stop() {
    if (!state.reading) return
    setState("reading", undefined)
    return speech?.stop()
  }
  const cancel = () => void stop()?.catch(() => undefined)
  makeEventListener(props.closing, "abort", cancel, { once: true })
  onCleanup(() => {
    cancel()
    // The dialog stack opens this reader without a Kobalte trigger to restore.
    if (props.closing.aborted)
      requestAnimationFrame(() => {
        if (!dialog.active && props.trigger.isConnected) props.trigger.focus({ preventScroll: true })
      })
  })

  async function listen() {
    if (!speech || props.closing.aborted) return
    setState("error", undefined)
    if (state.reading) {
      await stop()?.catch(() => setState("error", "workbench.reader.speechFailed"))
      return
    }
    const request = Symbol()
    setState("reading", request)
    await speech.speak(article?.innerText.trim() || markdown(), language.intl()).catch(() => {
      if (state.reading === request) setState("error", "workbench.reader.speechFailed")
    })
    if (state.reading === request) setState("reading", undefined)
  }

  return (
    <Dialog fullscreen containerClass="wb-phone-reader" class="wb-phone-reader-content">
      <DialogHeader hideClose>
        <DialogTitle>{language.t("workbench.reader.title")}</DialogTitle>
        <button
          type="button"
          class="wb-phone-reader-close"
          aria-label={language.t("common.close")}
          onClick={dialog.close}
        >
          <WorkbenchIcon name="close" />
        </button>
      </DialogHeader>
      <article
        class="wb-phone-reader-body"
        ref={article}
        tabIndex={0}
        aria-label={language.t("workbench.reader.title")}
      >
        <For each={props.sections}>{(section) => <Markdown text={section.text} cacheKey={section.id} />}</For>
      </article>
      <footer class="wb-phone-reader-footer">
        <button type="button" onClick={copy}>
          <span aria-live="polite">{language.t(state.copied ? "ui.message.copied" : "workbench.chat.copy")}</span>
        </button>
        <Show when={available()}>
          <button type="button" onClick={listen}>
            {language.t(state.reading ? "workbench.reader.stop" : "workbench.reader.listen")}
          </button>
        </Show>
        <Show when={state.error}>{(error) => <span role="status">{language.t(error())}</span>}</Show>
      </footer>
    </Dialog>
  )
}
