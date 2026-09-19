import { type Component, onCleanup, onMount, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { useLanguage } from "@/context/language"
import { type DesktopPreferencePatch, type DesktopPreferences, usePlatform } from "@/context/platform"
import type { DesktopMenuAction } from "@/desktop-menu"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"

export const SettingsDesktopV2: Component = () => {
  const language = useLanguage()
  const platform = usePlatform()
  const [store, setStore] = createStore({
    preferences: undefined as DesktopPreferences | undefined,
    pinchZoom: false,
    loading: false,
    saving: false,
    exporting: false,
    error: "",
    exportedPath: "",
  })
  const load = async () => {
    if (!platform.desktopPreferences) return
    setStore({ loading: true, error: "" })
    await Promise.all([platform.desktopPreferences.get(), platform.getPinchZoomEnabled?.() ?? false])
      .then(([preferences, pinchZoom]) => setStore({ preferences, pinchZoom }))
      .catch(() => setStore("error", language.t("settings.desktop.loadError")))
      .finally(() => setStore("loading", false))
  }
  const save = async (patch: DesktopPreferencePatch) => {
    if (!platform.desktopPreferences || store.saving) return
    setStore({ saving: true, error: "" })
    await platform.desktopPreferences
      .update(patch)
      .then((preferences) => setStore("preferences", preferences))
      .catch(() => setStore("error", language.t("settings.desktop.saveError")))
      .finally(() => setStore("saving", false))
  }
  const pinch = async (enabled: boolean) => {
    setStore({ saving: true, error: "" })
    await Promise.resolve(platform.setPinchZoomEnabled?.(enabled))
      .then(() => setStore("pinchZoom", enabled))
      .catch(() => setStore("error", language.t("settings.desktop.saveError")))
      .finally(() => setStore("saving", false))
  }
  const action = async (value: DesktopMenuAction) => {
    setStore("error", "")
    await Promise.resolve(platform.runDesktopMenuAction?.(value)).catch(() =>
      setStore("error", language.t("settings.desktop.actionError")),
    )
  }
  const exportLogs = async () => {
    if (!platform.exportDebugLogs || store.exporting) return
    setStore({ exporting: true, error: "", exportedPath: "" })
    await platform
      .exportDebugLogs()
      .then((path) => setStore("exportedPath", path))
      .catch(() => setStore("error", language.t("settings.desktop.exportLogs.error")))
      .finally(() => setStore("exporting", false))
  }
  onMount(() => {
    const unsubscribe = platform.desktopPreferences?.subscribe((preferences) => setStore("preferences", preferences))
    if (unsubscribe) onCleanup(unsubscribe)
    void load()
  })

  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("settings.desktop.title")}</h2>
        <p class="settings-v2-subtitle">{language.t("settings.desktop.description")}</p>
      </div>
      <div class="settings-v2-tab-body">
        <Show
          when={platform.desktopPreferences}
          fallback={<p class="settings-v2-note">{language.t("settings.desktop.unavailable")}</p>}
        >
          <Show
            when={!store.loading}
            fallback={
              <p class="settings-v2-note" role="status">
                {language.t("common.loading")}
              </p>
            }
          >
            <Show when={store.preferences}>
              {(preferences) => (
                <>
                  <div class="settings-v2-section">
                    <h3 class="settings-v2-section-title">{language.t("settings.desktop.startup")}</h3>
                    <SettingsListV2>
                      <SettingsRowV2
                        title={language.t("settings.desktop.launchAtLogin")}
                        description={language.t(
                          preferences().launchAtLoginSupported
                            ? "settings.desktop.launchAtLogin.description"
                            : "settings.desktop.launchAtLogin.unsupported",
                        )}
                      >
                        <Switch
                          hideLabel
                          checked={preferences().launchAtLogin}
                          disabled={store.saving || !preferences().launchAtLoginSupported}
                          onChange={(enabled) => void save({ launchAtLogin: enabled })}
                        >
                          {language.t("settings.desktop.launchAtLogin")}
                        </Switch>
                      </SettingsRowV2>
                      <SettingsRowV2
                        title={language.t("settings.desktop.preventSleep")}
                        description={language.t("settings.desktop.preventSleep.description")}
                      >
                        <Switch
                          hideLabel
                          checked={preferences().preventSleep}
                          disabled={store.saving}
                          onChange={(enabled) => void save({ preventSleep: enabled })}
                        >
                          {language.t("settings.desktop.preventSleep")}
                        </Switch>
                      </SettingsRowV2>
                    </SettingsListV2>
                  </div>
                  <div class="settings-v2-section">
                    <h3 class="settings-v2-section-title">{language.t("settings.desktop.window")}</h3>
                    <SettingsListV2>
                      <SettingsRowV2
                        title={language.t("settings.desktop.alwaysOnTop")}
                        description={language.t("settings.desktop.alwaysOnTop.description")}
                      >
                        <Switch
                          hideLabel
                          checked={preferences().alwaysOnTop}
                          disabled={store.saving}
                          onChange={(enabled) => void save({ alwaysOnTop: enabled })}
                        >
                          {language.t("settings.desktop.alwaysOnTop")}
                        </Switch>
                      </SettingsRowV2>
                      <Show when={platform.setPinchZoomEnabled}>
                        <SettingsRowV2
                          title={language.t("settings.general.row.pinchZoom.title")}
                          description={language.t("settings.general.row.pinchZoom.description")}
                        >
                          <Switch
                            hideLabel
                            checked={store.pinchZoom}
                            disabled={store.saving}
                            onChange={(enabled) => void pinch(enabled)}
                          >
                            {language.t("settings.general.row.pinchZoom.title")}
                          </Switch>
                        </SettingsRowV2>
                      </Show>
                      <Show when={platform.runDesktopMenuAction}>
                        <SettingsRowV2
                          title={language.t("settings.desktop.zoom")}
                          description={language.t("settings.desktop.zoom.description")}
                        >
                          <div class="flex items-center gap-2">
                            <ButtonV2
                              variant="neutral"
                              aria-label={language.t("settings.desktop.zoom.out")}
                              disabled={(platform.webviewZoom?.() ?? 1) <= 0.2}
                              onClick={() => void action("view.zoomOut")}
                            >
                              −
                            </ButtonV2>
                            <ButtonV2
                              variant="neutral"
                              aria-label={language.t("settings.desktop.zoom.reset")}
                              onClick={() => void action("view.resetZoom")}
                            >
                              {language.t("settings.desktop.zoom.value", {
                                percent: Math.round((platform.webviewZoom?.() ?? 1) * 100),
                              })}
                            </ButtonV2>
                            <ButtonV2
                              variant="neutral"
                              aria-label={language.t("settings.desktop.zoom.in")}
                              disabled={(platform.webviewZoom?.() ?? 1) >= 10}
                              onClick={() => void action("view.zoomIn")}
                            >
                              +
                            </ButtonV2>
                          </div>
                        </SettingsRowV2>
                        <SettingsRowV2
                          title={language.t("settings.desktop.fullscreen")}
                          description={language.t("settings.desktop.fullscreen.description")}
                        >
                          <ButtonV2 variant="neutral" onClick={() => void action("view.toggleFullscreen")}>
                            {language.t(
                              platform.windowFullscreen?.()
                                ? "settings.desktop.fullscreen.exit"
                                : "settings.desktop.fullscreen.enter",
                            )}
                          </ButtonV2>
                        </SettingsRowV2>
                      </Show>
                    </SettingsListV2>
                  </div>
                </>
              )}
            </Show>
          </Show>
        </Show>
        <Show when={platform.exportDebugLogs}>
          <div class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.desktop.diagnostics")}</h3>
            <SettingsListV2>
              <SettingsRowV2
                title={language.t("settings.desktop.exportLogs")}
                description={language.t("settings.desktop.exportLogs.description")}
              >
                <ButtonV2 variant="neutral" disabled={store.exporting} onClick={() => void exportLogs()}>
                  {language.t(
                    store.exporting ? "settings.desktop.exportLogs.busy" : "settings.desktop.exportLogs.action",
                  )}
                </ButtonV2>
              </SettingsRowV2>
            </SettingsListV2>
            <Show when={store.exportedPath}>
              <p class="settings-v2-note break-all" role="status">
                {language.t("settings.desktop.exportLogs.saved", { path: store.exportedPath })}
              </p>
            </Show>
          </div>
        </Show>
        <Show when={store.error}>
          <div class="settings-v2-note" role="alert">
            <p>{store.error}</p>
            <Show when={!store.preferences && platform.desktopPreferences}>
              <ButtonV2 variant="neutral" disabled={store.loading} onClick={() => void load()}>
                {language.t("settings.desktop.retry")}
              </ButtonV2>
            </Show>
          </div>
        </Show>
      </div>
    </>
  )
}
