import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { SelectV2 } from "@trapgaint-ai/ui/v2/select-v2"
import { onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerProtocol, useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSettings } from "@/context/settings"
import { downloadExportFile, sessionExportFilename } from "@/utils/session-export"
import { showToast } from "@/utils/toast"
import { chatData, exportChats } from "./export-chats"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"

const sharing = ["manual", "auto", "disabled"] as const

export function SettingsDataControlsV2(props: { sessionID?: string; directory?: string }) {
  const sdk = useServerSDK()
  const sync = useServerSync()
  const protocol = useServerProtocol()
  const language = useLanguage()
  const platform = usePlatform()
  const settings = useSettings()
  const queryClient = useQueryClient()
  const config = useQuery(() => ({ ...sync().queryOptions.globalConfig(), enabled: protocol() === "v1" }))
  const [busy, setBusy] = createStore({ sharing: false, link: false, exporting: false })
  const [progress, setProgress] = createStore({ running: false, current: 0, total: 0 })
  let exporting: AbortController | undefined
  onCleanup(() => exporting?.abort())
  const save = (filename: string, data: unknown, signal?: AbortSignal) => {
    const file = data instanceof Blob ? data : new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
    if (platform.saveExportFile) return platform.saveExportFile(filename, file, signal)
    downloadExportFile(filename, file)
    return true
  }
  const exportAll = async () => {
    if (exporting) return exporting.abort()
    const controller = new AbortController()
    exporting = controller
    setProgress({ running: true, current: 0, total: 0 })
    await exportChats(sdk(), controller.signal, (current, total) => setProgress({ current, total }))
      .then(async (file) => {
        controller.signal.throwIfAborted()
        if (!(await save("trapgaint-chats.json", file, controller.signal))) return
        showToast({ variant: "success", title: language.t("settings.dataControls.exported") })
      })
      .catch(() => {
        if (!controller.signal.aborted)
          showToast({ variant: "error", title: language.t("settings.dataControls.exportError") })
      })
      .finally(() => {
        exporting = undefined
        setProgress("running", false)
      })
  }
  const exportChat = async () => {
    if (!props.sessionID || busy.exporting) return
    setBusy("exporting", true)
    await chatData(sdk(), props.sessionID, props.directory)
      .then(async (data) => {
        const filename = sessionExportFilename(data.info)
        if (!(await save(filename, data))) return
        showToast({
          variant: "success",
          title: language.t("toast.session.export.success.title"),
          description: language.t("toast.session.export.success.description", { filename }),
        })
      })
      .catch(() => showToast({ variant: "error", title: language.t("toast.session.export.failed.title") }))
      .finally(() => setBusy("exporting", false))
  }
  const setSharing = async (value: (typeof sharing)[number] | null) => {
    if (!value || busy.sharing || !config.data || protocol() !== "v1") return
    const server = sync()
    setBusy("sharing", true)
    await server
      .updateConfig({ share: value })
      .then(() => queryClient.invalidateQueries({ queryKey: server.queryOptions.globalConfig().queryKey }))
      .catch(() => showToast({ variant: "error", title: language.t("settings.dataControls.sharingError") }))
      .finally(() => setBusy("sharing", false))
  }
  const removeLink = async () => {
    if (!props.sessionID || busy.link || protocol() !== "v1") return
    const server = sync()
    setBusy("link", true)
    await sdk()
      .client.session.unshare({ sessionID: props.sessionID, directory: props.directory }, { throwOnError: true })
      .then((result) => {
        server.session.remember(result.data)
        showToast({ variant: "success", title: language.t("toast.session.unshare.success.title") })
      })
      .catch(() => showToast({ variant: "error", title: language.t("toast.session.unshare.failed.title") }))
      .finally(() => setBusy("link", false))
  }
  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("workbench.settings.dataControls")}</h2>
      </div>
      <div class="settings-v2-tab-body">
        <Show when={protocol() === "v1"}>
          <SettingsListV2>
            <SettingsRowV2
              title={language.t("settings.dataControls.sharing")}
              description={language.t("settings.dataControls.sharingDescription")}
            >
              <SelectV2
                appearance="inline"
                modal
                disabled={busy.sharing || !config.data}
                options={[...sharing]}
                current={config.data?.share ?? (config.data?.autoshare ? "auto" : "manual")}
                label={(value) => language.t(`settings.dataControls.sharing.${value}`)}
                aria-label={language.t("settings.dataControls.sharing")}
                onSelect={setSharing}
              />
            </SettingsRowV2>
            <Show when={props.sessionID && sync().session.get(props.sessionID)?.share?.url}>
              <SettingsRowV2
                title={language.t("settings.dataControls.currentLink")}
                description={language.t("settings.dataControls.currentLinkHint")}
              >
                <ButtonV2 type="button" variant="outline" disabled={busy.link} onClick={removeLink}>
                  {language.t("settings.dataControls.removeLink")}
                </ButtonV2>
              </SettingsRowV2>
            </Show>
          </SettingsListV2>
        </Show>
        <section class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("settings.dataControls.export")}</h3>
          <SettingsListV2>
            <SettingsRowV2
              title={language.t("settings.dataControls.exportAll")}
              description={
                progress.running ? (
                  <span role="status">
                    {progress.total
                      ? language.t("settings.dataControls.exportProgress", {
                          current: progress.current,
                          total: progress.total,
                        })
                      : language.t("settings.dataControls.exportStart")}
                  </span>
                ) : (
                  language.t("settings.dataControls.exportAllHint")
                )
              }
            >
              <ButtonV2
                type="button"
                variant="outline"
                aria-label={language.t(progress.running ? "common.cancel" : "settings.dataControls.exportAll")}
                onClick={exportAll}
              >
                {language.t(progress.running ? "common.cancel" : "common.export")}
              </ButtonV2>
            </SettingsRowV2>
            <SettingsRowV2
              title={language.t("settings.dataControls.exportChat")}
              description={language.t(
                props.sessionID ? "settings.dataControls.exportChatHint" : "settings.dataControls.noChat",
              )}
            >
              <ButtonV2
                type="button"
                variant="outline"
                aria-label={language.t("settings.dataControls.exportChat")}
                disabled={!props.sessionID || busy.exporting}
                onClick={exportChat}
              >
                {language.t("common.export")}
              </ButtonV2>
            </SettingsRowV2>
            <SettingsRowV2
              title={language.t("settings.dataControls.exportSettings")}
              description={language.t("settings.dataControls.exportSettingsHint")}
            >
              <ButtonV2
                type="button"
                variant="outline"
                aria-label={language.t("settings.dataControls.exportSettings")}
                disabled={!settings.ready() || busy.exporting || progress.running}
                onClick={async () => {
                  setBusy("exporting", true)
                  await Promise.resolve()
                    .then(() => save("trapgaint-settings.json", settings.current))
                    .then((saved) => {
                      if (saved) showToast({ variant: "success", title: language.t("settings.dataControls.preferencesExported") })
                    })
                    .catch(() => showToast({ variant: "error", title: language.t("settings.dataControls.exportError") }))
                    .finally(() => setBusy("exporting", false))
                }}
              >
                {language.t("common.export")}
              </ButtonV2>
            </SettingsRowV2>
          </SettingsListV2>
        </section>
      </div>
    </>
  )
}
