import { type Component, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { SelectV2 } from "@trapgaint-ai/ui/v2/select-v2"
import { useTheme } from "@trapgaint-ai/ui/theme/context"
import { useSettings } from "@/context/settings"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { getAppLogoStyle, setAppLogoStyle, type AppLogoStyle } from "@/components/app-logos"
import { SettingsRowV2 } from "./parts/row"
import { SettingsListV2 } from "./parts/list"
import { AppearanceSection } from "./general"
import { createAppearanceSettingsController } from "./general-controllers"

export type AppIconStyle = "current" | "dark" | "light"
export const ACCENT_PRESETS = [
  { id: "blue", label: "settings.expanded.accent.blue", hex: "#2563eb" },
  { id: "cyan", label: "settings.expanded.accent.cyan", hex: "#00e5ff" },
  { id: "purple", label: "settings.expanded.accent.purple", hex: "#a855f7" },
  { id: "emerald", label: "settings.expanded.accent.emerald", hex: "#22c55e" },
  { id: "orange", label: "settings.expanded.accent.orange", hex: "#f97316" },
  { id: "rose", label: "settings.expanded.accent.rose", hex: "#f43f5e" },
  { id: "amber", label: "settings.expanded.accent.amber", hex: "#f59e0b" },
] as const

const logos = ["classic", "chatgpt", "minimal", "cyber"] as const
const icons = ["current", "dark", "light"] as const
const schemes = ["system", "light", "dark"] as const

export const SettingsCustomizationV2: Component = () => {
  const theme = useTheme()
  const settings = useSettings()
  const language = useLanguage()
  const platform = usePlatform()
  const appearance = createAppearanceSettingsController()
  const [store, setStore] = createStore({
    accent: localStorage.getItem("trapgaint-accent-color") ?? "#2563eb",
    logo: getAppLogoStyle(),
    icon: (localStorage.getItem("trapgaint-app-icon") ?? "current") as AppIconStyle,
    copied: false,
    error: "",
  })
  const selectAccent = (hex: string) => {
    setStore("accent", hex)
    localStorage.setItem("trapgaint-accent-color", hex)
    document.documentElement.style.setProperty("--color-accent", hex)
    document.documentElement.style.setProperty("--theme-accent", hex)
    window.dispatchEvent(new CustomEvent("trapgaint-accent-changed", { detail: hex }))
  }
  const selectLogo = (logo: AppLogoStyle) => {
    setStore("logo", logo)
    setAppLogoStyle(logo)
  }
  const selectIcon = async (icon: AppIconStyle) => {
    await platform.setDockIcon?.(icon)
    localStorage.setItem("trapgaint-app-icon", icon)
    setStore("icon", icon)
  }
  const copy = async () => {
    setStore({ copied: false, error: "" })
    await navigator.clipboard
      .writeText(
        JSON.stringify(
          {
            scheme: theme.colorScheme(),
            theme: theme.themeId(),
            accent: store.accent,
            logo: store.logo,
            icon: store.icon,
            ...settings.current.appearance,
          },
          null,
          2,
        ),
      )
      .then(() => setStore("copied", true))
      .catch(() => setStore("error", language.t("settings.expanded.copyFailed")))
  }
  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("settings.expanded.appearance")}</h2>
        <p class="settings-v2-subtitle">{language.t("settings.expanded.appearance.description")}</p>
      </div>
      <div class="settings-v2-tab-body">
        <div class="settings-v2-theme-cards" role="group" aria-label={language.t("settings.expanded.scheme")}>
          <For each={schemes}>
            {(scheme) => (
              <button
                type="button"
                class="settings-v2-theme-card"
                data-scheme={scheme}
                aria-pressed={theme.colorScheme() === scheme}
                onClick={() => theme.setColorScheme(scheme)}
              >
                <span class="settings-v2-theme-preview" aria-hidden="true">
                  <Show when={scheme === "system"}>
                    <div class="settings-v2-theme-preview-layer" data-theme="light">
                      <span />
                      <span>
                        <i />
                        <i />
                        <i />
                      </span>
                    </div>
                    <div class="settings-v2-theme-preview-layer" data-theme="dark">
                      <span />
                      <span>
                        <i />
                        <i />
                        <i />
                      </span>
                    </div>
                  </Show>
                  <Show when={scheme !== "system"}>
                    <div class="settings-v2-theme-preview-layer" data-theme={scheme}>
                      <span />
                      <span>
                        <i />
                        <i />
                        <i />
                      </span>
                    </div>
                  </Show>
                </span>
                <span>{language.t(`theme.scheme.${scheme}`)}</span>
              </button>
            )}
          </For>
        </div>
        <AppearanceSection controller={appearance} />
        <SettingsListV2>
          <SettingsRowV2
            title={language.t("settings.expanded.accent")}
            description={language.t("settings.expanded.accent.description")}
          >
            <div class="settings-v2-swatches">
              <For each={ACCENT_PRESETS}>
                {(accent) => (
                  <button
                    type="button"
                    class="settings-v2-swatch"
                    style={{ background: accent.hex }}
                    aria-label={language.t(accent.label)}
                    title={language.t(accent.label)}
                    aria-pressed={store.accent.toLowerCase() === accent.hex}
                    onClick={() => selectAccent(accent.hex)}
                  />
                )}
              </For>
              <input
                type="color"
                value={store.accent}
                aria-label={language.t("settings.expanded.accent.custom")}
                onInput={(event) => selectAccent(event.currentTarget.value)}
              />
            </div>
          </SettingsRowV2>

          <Show when={platform.platform === "desktop" && platform.os === "macos" && platform.setDockIcon}>
            <SettingsRowV2
              title={language.t("settings.expanded.icon")}
              description={language.t("settings.expanded.icon.description")}
            >
              <SelectV2
                appearance="inline"
                options={[...icons]}
                current={store.icon}
                label={(icon) => language.t(`settings.expanded.icon.${icon}`)}
                onSelect={(icon) => icon && void selectIcon(icon)}
              />
            </SettingsRowV2>
          </Show>
        </SettingsListV2>
        <div class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("settings.expanded.accessibility")}</h3>
          <SettingsListV2>
            <SettingsRowV2
              title={language.t("settings.expanded.fontSize")}
              description={language.t("settings.expanded.fontSize.description")}
            >
              <SelectV2
                appearance="inline"
                options={[12, 13, 14, 15, 16, 18, 20]}
                current={settings.appearance.fontSize()}
                label={(size) => `${size}px`}
                onSelect={(size) => size && settings.appearance.setFontSize(size)}
              />
            </SettingsRowV2>
            <SettingsRowV2
              title={language.t("settings.expanded.motion")}
              description={language.t("settings.expanded.motion.description")}
            >
              <Switch
                aria-label={language.t("settings.expanded.motion")}
                checked={settings.appearance.reducedMotion()}
                onChange={settings.appearance.setReducedMotion}
              />
            </SettingsRowV2>

            <SettingsRowV2
              title={language.t("settings.expanded.pointer")}
              description={language.t("settings.expanded.pointer.description")}
            >
              <Switch
                aria-label={language.t("settings.expanded.pointer")}
                checked={settings.appearance.pointerCursor()}
                onChange={settings.appearance.setPointerCursor}
              />
            </SettingsRowV2>
          </SettingsListV2>
        </div>
        <SettingsListV2>
          <SettingsRowV2
            title={language.t("settings.expanded.copyTheme")}
            description={language.t("settings.expanded.copyTheme.description")}
          >
            <ButtonV2 variant="neutral" onClick={() => void copy()}>
              {language.t(store.copied ? "settings.expanded.copied" : "settings.expanded.copy")}
            </ButtonV2>
          </SettingsRowV2>
        </SettingsListV2>
        <Show when={store.error}>
          <p role="alert" class="settings-v2-note">
            {store.error}
          </p>
        </Show>
      </div>
    </>
  )
}
