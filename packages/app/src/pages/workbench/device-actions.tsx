import { GenericTool } from "@trapgaint-ai/session-ui/basic-tool"
import { ToolRegistry, type ToolProps } from "@trapgaint-ai/session-ui/message-part"
import { createMemo, createSignal, Show } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { downloadAction } from "./download-action"
import "./device-actions.css"

function DeviceAction(props: ToolProps) {
  const platform = usePlatform()
  const sdk = useServerSDK()
  const language = useLanguage()
  const [status, setStatus] = createSignal<"idle" | "busy" | "saved" | "opened" | "canceled" | "failed">("idle")
  const action = createMemo(() => {
    if (props.status !== "completed" || props.metadata.action !== props.tool) return
    if (props.tool === "download") {
      if (platform.os !== "android" || !platform.saveDownload) return
      const file = downloadAction(ServerConnection.defaultDirectory(sdk().server), props.metadata)
      if (file) return { ...file, label: undefined, content: undefined }
      return
    }
    const input: Record<string, unknown> = props.input
    if (props.tool === "create_pdf") {
      if (typeof input.title !== "string" || !input.title.trim() || input.title.length > 120) return
      if (typeof input.content !== "string" || !input.content.trim() || input.content.length > 60_000) return
      return { type: "pdf" as const, title: input.title, content: input.content }
    }
    if (props.tool !== "set_alarm") return
    if (typeof input.hour !== "number" || !Number.isInteger(input.hour) || input.hour < 0 || input.hour > 23) return
    if (typeof input.minute !== "number" || !Number.isInteger(input.minute) || input.minute < 0 || input.minute > 59)
      return
    if (input.label !== undefined && (typeof input.label !== "string" || input.label.length > 120)) return
    const time = [input.hour, input.minute].map((n) => String(n).padStart(2, "0")).join(":")
    return {
      type: "alarm" as const,
      title: language.t("workbench.chat.alarm", { time }),
      hour: input.hour,
      minute: input.minute,
      label: input.label,
    }
  })
  const pdf = () => action()?.type === "pdf"
  const download = () => action()?.type === "download"
  const available = () => (download() ? platform.saveDownload : pdf() ? platform.savePdf : platform.openAlarm)
  const buttonLabel = () => {
    if (status() === "saved") return language.t("workbench.chat.savePdfAgain")
    if (status() === "opened") return language.t("workbench.chat.openAlarmAgain")
    if (download()) return language.t("common.save")
    return language.t(pdf() ? "workbench.chat.savePdf" : "workbench.chat.openAlarm")
  }
  const feedback = () => {
    if (!available()) return language.t("workbench.chat.deviceUnavailable")
    switch (status()) {
      case "busy":
        return language.t("workbench.chat.deviceBusy")
      case "saved":
        return language.t(download() ? "workbench.chat.fileSaved" : "workbench.chat.pdfSaved")
      case "opened":
        return language.t("workbench.chat.alarmOpened")
      case "canceled":
        return language.t("workbench.chat.pdfCanceled")
      case "failed":
        if (download()) return language.t("workbench.chat.fileFailed")
        return language.t(pdf() ? "workbench.chat.pdfFailed" : "workbench.chat.alarmFailed")
    }
  }
  async function activate(event: MouseEvent) {
    const item = action()
    if (!item || status() === "busy" || event.detail > 1 || !available()) return
    setStatus("busy")
    try {
      if (item.type === "download" && platform.saveDownload) {
        const saved = await platform.saveDownload({ filepath: item.filepath, bytes: item.bytes, mime: item.mime })
        setStatus(saved ? "saved" : "canceled")
        return
      }
      if (item.type === "pdf" && platform.savePdf) {
        const saved = await platform.savePdf({ title: item.title, content: item.content })
        setStatus(saved ? "saved" : "canceled")
        return
      }
      if (item.type === "alarm" && platform.openAlarm) {
        await platform.openAlarm({ hour: item.hour, minute: item.minute, label: item.label })
        setStatus("opened")
      }
    } catch {
      setStatus("failed")
    }
  }
  return (
    <Show when={action()} fallback={<GenericTool {...props} />}>
      {(item) => (
        <section class="wb-device-action">
          <div>
            <strong dir="auto">{item().title}</strong>
            <Show when={item().label}>
              <p dir="auto">{item().label}</p>
            </Show>
            <Show when={item().content}>
              <details onToggle={() => props.onSizeChange?.()}>
                <summary>{language.t("workbench.chat.previewPdf")}</summary>
                <p dir="auto">{item().content}</p>
              </details>
            </Show>
          </div>
          <button type="button" disabled={!available() || status() === "busy"} onClick={activate}>
            {buttonLabel()}
          </button>
          <span role="status">{feedback()}</span>
        </section>
      )}
    </Show>
  )
}

ToolRegistry.register({ name: "create_pdf", render: DeviceAction })
ToolRegistry.register({ name: "set_alarm", render: DeviceAction })
ToolRegistry.register({ name: "download", render: DeviceAction })
