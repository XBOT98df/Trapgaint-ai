import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js"
import type { SessionStatus } from "@trapgaint-ai/sdk/v2/client"
import { useI18n } from "@trapgaint-ai/ui/context/i18n"
import { Card } from "@trapgaint-ai/ui/card"
import { Tooltip } from "@trapgaint-ai/ui/tooltip"
const RetryAlertIcon = (props: { class?: string }) => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" class={props.class} fill="currentColor">
    <linearGradient id="SVGID_1__MkkC90931IdW_gr1" x1="5.087" x2="18.913" y1="9.096" y2="22.921" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
      <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
    </linearGradient>
    <path fill="url(#SVGID_1__MkkC90931IdW_gr1)" d="M13.7,4c-0.4-0.6-1-1-1.7-1s-1.4,0.4-1.7,1l-8,14c-0.4,0.6-0.4,1.4,0,2c0.4,0.6,1,1,1.7,1h16 c0.7,0,1.4-0.4,1.7-1c0.4-0.6,0.4-1.4,0-2L13.7,4z" />
    <linearGradient id="SVGID_00000025426335009787241990000014780898151064139416__MkkC90931IdW_gr2" x1="5.087" x2="18.913" y1="9.096" y2="22.921" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
      <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
      <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
    </linearGradient>
    <path fill="url(#SVGID_00000025426335009787241990000014780898151064139416__MkkC90931IdW_gr2)" d="M12,3.5c0.5,0,1,0.3,1.3,0.7l8,14 c0.3,0.5,0.3,1,0,1.5c-0.3,0.5-0.8,0.7-1.3,0.7H4c-0.5,0-1-0.3-1.3-0.7c-0.3-0.5-0.3-1,0-1.5l8-14C11,3.8,11.5,3.5,12,3.5 M12,3 c-0.7,0-1.4,0.4-1.7,1l-8,14c-0.4,0.6-0.4,1.4,0,2c0.4,0.6,1,1,1.7,1h16c0.7,0,1.4-0.4,1.7-1c0.4-0.6,0.4-1.4,0-2l-8-14 C13.4,3.4,12.7,3,12,3L12,3z" />
    <linearGradient id="SVGID_00000021821221917615780640000010445145478020538795__MkkC90931IdW_gr3" x1="3.293" x2="6.707" y1="2.293" y2="5.707" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
      <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
    </linearGradient>
    <path fill="url(#SVGID_00000021821221917615780640000010445145478020538795__MkkC90931IdW_gr3)" d="M5.3,5.7C5.5,5.9,5.7,6,6,6 s0.5-0.1,0.7-0.3c0.4-0.4,0.4-1,0-1.4l-2-2c-0.4-0.4-1-0.4-1.4,0s-0.4,1,0,1.4L5.3,5.7z" />
    <linearGradient id="SVGID_00000129921128908636403880000007573745560875888549__MkkC90931IdW_gr4" x1="3.293" x2="6.707" y1="2.293" y2="5.707" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
      <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
      <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
    </linearGradient>
    <path fill="url(#SVGID_00000129921128908636403880000007573745560875888549__MkkC90931IdW_gr4)" d="M4,2.5c0.1,0,0.3,0.1,0.4,0.1l2,2 C6.4,4.7,6.5,4.9,6.5,5c0,0.1-0.1,0.3-0.1,0.4C6.3,5.4,6.1,5.5,6,5.5S5.7,5.4,5.6,5.4l-2-2C3.6,3.3,3.5,3.1,3.5,3 c0-0.1,0.1-0.3,0.1-0.4C3.7,2.6,3.9,2.5,4,2.5 M4,2C3.7,2,3.5,2.1,3.3,2.3c-0.4,0.4-0.4,1,0,1.4l2,2C5.5,5.9,5.7,6,6,6 s0.5-0.1,0.7-0.3c0.4-0.4,0.4-1,0-1.4l-2-2C4.5,2.1,4.3,2,4,2L4,2z" />
    <g>
      <linearGradient id="SVGID_00000058555493893815111190000004448820961851268274__MkkC90931IdW_gr5" x1="1.543" x2="4.457" y1="6.043" y2="8.957" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
        <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
      </linearGradient>
      <path fill="url(#SVGID_00000058555493893815111190000004448820961851268274__MkkC90931IdW_gr5)" d="M4,9c0.4,0,0.7-0.2,0.9-0.6 c0.2-0.5,0-1.1-0.4-1.3l-2-1C2,5.9,1.4,6.1,1.1,6.6C0.9,7,1.1,7.6,1.6,7.9l2,1C3.7,9,3.8,9,4,9z" />
      <linearGradient id="SVGID_00000043434809519267530360000003660354808410990765__MkkC90931IdW_gr6" x1="1.543" x2="4.457" y1="6.043" y2="8.957" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
        <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
        <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
      </linearGradient>
      <path fill="url(#SVGID_00000043434809519267530360000003660354808410990765__MkkC90931IdW_gr6)" d="M2,6.5c0.1,0,0.2,0,0.2,0.1l2,1 C4.5,7.7,4.6,8,4.4,8.2C4.4,8.4,4.2,8.5,4,8.5c-0.1,0-0.2,0-0.2-0.1l-2-1C1.7,7.4,1.6,7.3,1.5,7.2c0-0.1,0-0.3,0-0.4 C1.6,6.6,1.8,6.5,2,6.5 M2,6C1.6,6,1.3,6.2,1.1,6.6C0.9,7,1.1,7.6,1.6,7.9l2,1C3.7,9,3.8,9,4,9c0.4,0,0.7-0.2,0.9-0.6 c0.2-0.5,0-1.1-0.4-1.3l-2-1C2.3,6,2.2,6,2,6L2,6z" />
    </g>
    <g>
      <linearGradient id="SVGID_00000145016927458082880620000002325133791501322418__MkkC90931IdW_gr7" x1="18.293" x2="19.707" y1="3.293" y2="4.707" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
        <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
      </linearGradient>
      <path fill="url(#SVGID_00000145016927458082880620000002325133791501322418__MkkC90931IdW_gr7)" d="M18,6c0.3,0,0.5-0.1,0.7-0.3l2-2 c0.4-0.4,0.4-1,0-1.4s-1-0.4-1.4,0l-2,2c-0.4,0.4-0.4,1,0,1.4C17.5,5.9,17.7,6,18,6z" />
      <linearGradient id="SVGID_00000026864135215776310140000000937374978021455526__MkkC90931IdW_gr8" x1="18.293" x2="19.707" y1="3.293" y2="4.707" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
        <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
        <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
      </linearGradient>
      <path fill="url(#SVGID_00000026864135215776310140000000937374978021455526__MkkC90931IdW_gr8)" d="M20,2.5c0.1,0,0.3,0.1,0.4,0.1 c0.1,0.1,0.1,0.2,0.1,0.4c0,0.1-0.1,0.3-0.1,0.4l-2,2c-0.1,0.1-0.2,0.1-0.4,0.1s-0.3-0.1-0.4-0.1c-0.1-0.1-0.1-0.2-0.1-0.4 c0-0.1,0.1-0.3,0.1-0.4l2-2C19.7,2.6,19.9,2.5,20,2.5 M20,2c-0.3,0-0.5,0.1-0.7,0.3l-2,2c-0.4,0.4-0.4,1,0,1.4 C17.5,5.9,17.7,6,18,6s0.5-0.1,0.7-0.3l2-2c0.4-0.4,0.4-1,0-1.4C20.5,2.1,20.3,2,20,2L20,2z" />
    </g>
    <g>
      <linearGradient id="SVGID_00000101082977433901959080000004075643181267613883__MkkC90931IdW_gr9" x1="20.043" x2="21.957" y1="6.543" y2="8.457" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
        <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
      </linearGradient>
      <path fill="url(#SVGID_00000101082977433901959080000004075643181267613883__MkkC90931IdW_gr9)" d="M22.9,6.6c-0.2-0.5-0.8-0.7-1.3-0.4l-2,1 c-0.5,0.2-0.7,0.8-0.4,1.3C19.3,8.8,19.6,9,20,9c0.1,0,0.3,0,0.4-0.1l2-1C22.9,7.6,23.1,7,22.9,6.6z" />
      <linearGradient id="SVGID_00000143598947858052487890000016357741730526528424__MkkC90931IdW_gr10" x1="20.043" x2="21.957" y1="6.543" y2="8.457" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
        <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
        <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
      </linearGradient>
      <path fill="url(#SVGID_00000143598947858052487890000016357741730526528424__MkkC90931IdW_gr10)" d="M22,6.5c0.2,0,0.4,0.1,0.4,0.3 c0.1,0.1,0.1,0.3,0,0.4c0,0.1-0.1,0.2-0.3,0.3l-2,1c-0.1,0-0.1,0.1-0.2,0.1c-0.2,0-0.4-0.1-0.4-0.3c-0.1-0.2,0-0.5,0.2-0.7l2-1 C21.8,6.5,21.9,6.5,22,6.5 M22,6c-0.2,0-0.3,0-0.4,0.1l-2,1c-0.5,0.2-0.7,0.8-0.4,1.3C19.3,8.8,19.6,9,20,9c0.1,0,0.3,0,0.4-0.1 l2-1c0.5-0.2,0.7-0.8,0.4-1.3C22.7,6.2,22.4,6,22,6L22,6z" />
    </g>
    <g>
      <linearGradient id="SVGID_00000167381541469521083280000008101744917720654501__MkkC90931IdW_gr11" x1="8.986" x2="15.01" y1="10.482" y2="16.507" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
        <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
      </linearGradient>
      <path fill="url(#SVGID_00000167381541469521083280000008101744917720654501__MkkC90931IdW_gr11)" d="M13.2,17.6C13.2,18,13,19,12,19 s-1.2-1-1.2-1.4c0-0.4,0.2-1.4,1.2-1.4S13.2,17.3,13.2,17.6z M10.8,14V9.2C10.8,8.5,11.3,8,12,8h0c0.7,0,1.2,0.5,1.2,1.2V14 c0,0.7-0.6,1.2-1.2,1.2h0C11.3,15.2,10.8,14.7,10.8,14z" />
    </g>
  </svg>
)

export function SessionRetry(props: { status: SessionStatus; show?: boolean }) {
  const i18n = useI18n()
  const retry = createMemo(() => {
    if (props.status.type !== "retry") return
    return props.status
  })
  const [seconds, setSeconds] = createSignal(0)
  createEffect(
    on(retry, (current) => {
      if (!current) return
      const update = () => {
        const next = retry()?.next
        if (!next) return
        setSeconds(Math.round((next - Date.now()) / 1000))
      }
      update()
      const timer = setInterval(update, 1000)
      onCleanup(() => clearInterval(timer))
    }),
  )
  const message = createMemo(() => {
    const current = retry()
    if (!current) return ""
    if (current.message.includes("exceeded your current quota") && current.message.includes("gemini")) {
      return i18n.t("ui.sessionTurn.retry.geminiHot")
    }
    if (current.message.length > 80) return current.message.slice(0, 80) + "..."
    return current.message
  })
  const truncated = createMemo(() => {
    const current = retry()
    if (!current) return false
    return current.message.length > 80
  })
  const info = createMemo(() => {
    const current = retry()
    if (!current) return ""
    const count = Math.max(0, seconds())
    const delay = count > 0 ? i18n.t("ui.sessionTurn.retry.inSeconds", { seconds: count }) : ""
    const retrying = i18n.t("ui.sessionTurn.retry.retrying")
    const line = [retrying, delay].filter(Boolean).join(" ")
    if (!line) return i18n.t("ui.sessionTurn.retry.attempt", { attempt: current.attempt })
    return i18n.t("ui.sessionTurn.retry.attemptLine", { line, attempt: current.attempt })
  })

  return (
    <Show when={retry() && (props.show ?? true)}>
      <div data-slot="session-turn-retry">
        <Card variant="error" class="error-card before:!hidden !pl-0">
          <div class="flex items-start gap-2">
            <RetryAlertIcon class="size-4 mt-0.5 shrink-0" />
            <div class="min-w-0">
              <Show when={truncated()} fallback={<div data-slot="session-turn-retry-message">{message()}</div>}>
                <Tooltip value={retry()?.message ?? ""} placement="top">
                  <div data-slot="session-turn-retry-message" class="cursor-help truncate">
                    {message()}
                  </div>
                </Tooltip>
              </Show>
              <Show when={info()}>{(line) => <div data-slot="session-turn-retry-info">{line()}</div>}</Show>
            </div>
          </div>
        </Card>
      </div>
    </Show>
  )
}
