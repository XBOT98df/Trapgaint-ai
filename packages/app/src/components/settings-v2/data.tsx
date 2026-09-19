import { type Component, createEffect, createMemo, For, onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { TextInputV2 } from "@trapgaint-ai/ui/v2/text-input-v2"
import { showToast } from "@trapgaint-ai/ui/toast"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { downloadSessionExport, fetchSessionExport, sessionExportFilename } from "@/utils/session-export"
import { notifySessionTabsRemoved } from "../titlebar-session-events"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import {
  exportSettingsData,
  loadSettingsDataSessions,
  SETTINGS_DATA_EXPORT_LIMIT,
  SettingsDataLimitError,
  type SettingsDataSession,
} from "./data-helpers"
import "./settings-v2.css"

export const SettingsDataV2: Component = () => {
  const language = useLanguage()
  const sdk = useServerSDK()
  const [store, setStore] = createStore({
    search: "",
    refresh: 0,
    sessions: [] as SettingsDataSession[],
    cursor: undefined as string | undefined,
    loading: true,
    failed: false,
    busy: undefined as string | undefined,
    deleting: undefined as SettingsDataSession | undefined,
    exporting: false,
    completed: 0,
    total: 0,
  })
  let archiveRequest: AbortController | undefined
  let exportRequest: AbortController | undefined
  const archived = createMemo(() => store.sessions.filter((session) => typeof session.time.archived === "number"))
  const title = (session: SettingsDataSession) => session.title || language.t("command.session.new")

  const load = async (append = false) => {
    archiveRequest?.abort()
    const controller = new AbortController()
    archiveRequest = controller
    const server = sdk()
    setStore({ loading: true, failed: false })
    await loadSettingsDataSessions({
      list: (input, options) => server.currentApi.session.list(input, options),
      search: store.search.trim() || undefined,
      cursor: append ? store.cursor : undefined,
      signal: controller.signal,
    })
      .then((result) => {
        if (controller.signal.aborted) return
        setStore({
          sessions: append
            ? [...new Map([...store.sessions, ...result.sessions].map((session) => [session.id, session])).values()]
            : result.sessions,
          cursor: result.cursor,
        })
      })
      .catch(() => {
        if (!controller.signal.aborted) setStore("failed", true)
      })
      .finally(() => {
        if (!controller.signal.aborted) setStore("loading", false)
      })
  }

  createEffect(() => {
    sdk()
    store.search
    store.refresh
    archiveRequest?.abort()
    setStore({ sessions: [], cursor: undefined, loading: true, failed: false, deleting: undefined })
    const timer = setTimeout(() => void load(), 180)
    onCleanup(() => clearTimeout(timer))
  })
  onCleanup(() => {
    archiveRequest?.abort()
    exportRequest?.abort()
  })

  const mutate = async (session: SettingsDataSession, operation: "restore" | "delete") => {
    if (store.busy) return
    const server = sdk()
    setStore("busy", session.id)
    await (
      operation === "restore"
        ? server.client.session.update({
            sessionID: session.id,
            directory: session.location.directory,
            time: { archived: null },
          })
        : server.api.session.remove({ sessionID: session.id, directory: session.location.directory })
    )
      .then(() => {
        setStore("sessions", (sessions) => sessions.filter((item) => item.id !== session.id))
        setStore("deleting", undefined)
        if (operation === "delete") {
          notifySessionTabsRemoved({ directory: session.location.directory, sessionIDs: [session.id] })
          setStore("refresh", (value) => value + 1)
        }
        showToast({
          variant: "success",
          title: language.t(
            operation === "restore" ? "settings.data.archived.restored" : "settings.data.archived.deleted",
          ),
        })
      })
      .catch(() =>
        showToast({
          variant: "error",
          title: language.t(
            operation === "restore" ? "settings.data.archived.restoreFailed" : "settings.data.archived.deleteFailed",
          ),
        }),
      )
      .finally(() => setStore("busy", undefined))
  }

  const exportOne = async (session: SettingsDataSession) => {
    if (store.busy) return
    setStore("busy", session.id)
    await fetchSessionExport({
      sessionID: session.id,
      client: sdk().createClient({ directory: session.location.directory }),
    })
      .then((data) => downloadSessionExport(sessionExportFilename(data.info), data))
      .catch(() => showToast({ variant: "error", title: language.t("settings.data.export.failed") }))
      .finally(() => setStore("busy", undefined))
  }

  const exportAll = async () => {
    if (store.exporting) return
    const controller = new AbortController()
    exportRequest = controller
    const server = sdk()
    setStore({ exporting: true, completed: 0, total: 0 })
    await loadSettingsDataSessions({
      list: (input, options) => server.currentApi.session.list(input, options),
      signal: controller.signal,
      limit: SETTINGS_DATA_EXPORT_LIMIT + 1,
    })
      .then(async (result) => {
        if (result.cursor || result.sessions.length > SETTINGS_DATA_EXPORT_LIMIT) throw new SettingsDataLimitError()
        if (result.sessions.length === 0) {
          showToast({ title: language.t("settings.data.export.empty") })
          return
        }
        const data = await exportSettingsData({
          sessions: result.sessions,
          signal: controller.signal,
          fetch: (session) =>
            fetchSessionExport({
              sessionID: session.id,
              client: server.createClient({ directory: session.location.directory, signal: controller.signal }),
            }),
          onProgress: (completed, total) => setStore({ completed, total }),
        })
        downloadSessionExport(`trapgaint-conversations-${new Date().toISOString().slice(0, 10)}.json`, data)
        showToast({ variant: "success", title: language.t("settings.data.export.success") })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        showToast({
          variant: "error",
          title: language.t(
            error instanceof SettingsDataLimitError ? "settings.data.export.limit" : "settings.data.export.failed",
          ),
        })
      })
      .finally(() => setStore("exporting", false))
  }

  return (
    <>
      <div class="settings-v2-tab-header settings-v2-tab-header--stacked">
        <h2 class="settings-v2-tab-title">{language.t("settings.data.title")}</h2>
        <p class="settings-v2-note">{language.t("settings.data.description")}</p>
      </div>
      <div class="settings-v2-tab-body" data-component="settings-data">
        <section class="settings-v2-section">
          <SettingsListV2>
            <SettingsRowV2
              title={language.t("settings.data.export.title")}
              description={language.t("settings.data.export.description")}
            >
              <ButtonV2 variant="outline" disabled={store.exporting || !!store.busy} onClick={() => void exportAll()}>
                {language.t(store.exporting ? "settings.data.export.preparing" : "settings.data.export.button")}
              </ButtonV2>
            </SettingsRowV2>
          </SettingsListV2>
          <Show when={store.exporting}>
            <div class="flex items-center justify-between gap-3" role="status" aria-live="polite">
              <p class="settings-v2-note">
                {store.total > 0
                  ? language.t("settings.data.export.progress", { completed: store.completed, total: store.total })
                  : language.t("settings.data.export.preparing")}
              </p>
              <ButtonV2 variant="ghost" size="small" onClick={() => exportRequest?.abort()}>
                {language.t("common.cancel")}
              </ButtonV2>
            </div>
          </Show>
        </section>
        <section class="settings-v2-section">
          <div class="flex items-center justify-between gap-3">
            <h3 class="settings-v2-section-title">{language.t("settings.data.archived.title")}</h3>
            <ButtonV2
              size="small"
              variant="ghost"
              disabled={store.loading || !!store.busy}
              onClick={() => setStore("refresh", (value) => value + 1)}
            >
              {language.t("settings.data.archived.refresh")}
            </ButtonV2>
          </div>
          <p class="settings-v2-note">{language.t("settings.data.archived.description")}</p>
          <TextInputV2
            type="search"
            value={store.search}
            onInput={(event) => setStore("search", event.currentTarget.value)}
            aria-label={language.t("settings.data.archived.search")}
            placeholder={language.t("settings.data.archived.search")}
          />
          <Show when={store.failed}>
            <p class="settings-v2-note" role="alert">
              {language.t("settings.data.archived.failed")}
            </p>
          </Show>
          <Show when={store.loading}>
            <p class="settings-v2-note" role="status">
              {language.t("common.loading")}
            </p>
          </Show>
          <Show when={!store.loading && !store.failed && archived().length === 0}>
            <p class="settings-v2-note">
              {language.t(store.search ? "settings.data.archived.noResults" : "settings.data.archived.empty")}
            </p>
          </Show>
          <Show when={archived().length > 0}>
            <SettingsListV2>
              <For each={archived()}>
                {(session) => (
                  <div>
                    <SettingsRowV2 title={title(session)} description={session.location.directory}>
                      <div class="flex flex-wrap items-center justify-end gap-1">
                        <ButtonV2
                          size="small"
                          variant="ghost"
                          disabled={!!store.busy || store.exporting}
                          aria-label={language.t("settings.data.archived.exportLabel", { title: title(session) })}
                          onClick={() => void exportOne(session)}
                        >
                          {language.t("settings.data.export.button")}
                        </ButtonV2>
                        <ButtonV2
                          size="small"
                          variant="outline"
                          disabled={!!store.busy || store.exporting}
                          aria-label={language.t("settings.data.archived.restoreLabel", { title: title(session) })}
                          onClick={() => void mutate(session, "restore")}
                        >
                          {language.t(
                            store.busy === session.id
                              ? "settings.data.archived.working"
                              : "settings.data.archived.restore",
                          )}
                        </ButtonV2>
                        <ButtonV2
                          size="small"
                          variant="ghost"
                          disabled={!!store.busy || store.exporting}
                          aria-label={language.t("settings.data.archived.deleteLabel", { title: title(session) })}
                          onClick={() => setStore("deleting", session)}
                        >
                          {language.t("common.delete")}
                        </ButtonV2>
                      </div>
                    </SettingsRowV2>
                    <Show when={store.deleting?.id === session.id}>
                      <div
                        class="flex flex-col gap-3 px-4 pb-4"
                        role="alertdialog"
                        aria-label={language.t("settings.data.archived.deleteTitle")}
                      >
                        <p class="settings-v2-note">
                          {language.t("settings.data.archived.deleteDescription", { title: title(session) })}
                        </p>
                        <div class="flex justify-end gap-2">
                          <ButtonV2
                            size="small"
                            variant="ghost"
                            disabled={!!store.busy}
                            onClick={() => setStore("deleting", undefined)}
                          >
                            {language.t("common.cancel")}
                          </ButtonV2>
                          <ButtonV2
                            size="small"
                            variant="danger"
                            disabled={!!store.busy}
                            onClick={() => void mutate(session, "delete")}
                          >
                            {language.t("common.delete")}
                          </ButtonV2>
                        </div>
                      </div>
                    </Show>
                  </div>
                )}
              </For>
            </SettingsListV2>
          </Show>
          <Show when={store.cursor}>
            <p class="settings-v2-note">{language.t("settings.data.archived.partial")}</p>
            <ButtonV2 variant="outline" disabled={store.loading} onClick={() => void load(true)}>
              {language.t("settings.data.archived.more")}
            </ButtonV2>
          </Show>
        </section>
      </div>
    </>
  )
}
