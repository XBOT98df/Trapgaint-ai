import { For } from "solid-js"
import { useSettings } from "@/context/settings"
import { useLanguage } from "@/context/language"
import { Switch } from "@trapgaint-ai/ui/v2/switch-v2"
import { SelectV2 } from "@trapgaint-ai/ui/v2/select-v2"
import { TextInputV2 } from "@trapgaint-ai/ui/v2/text-input-v2"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"

export function SettingsPersonalizationV2() {
  const settings = useSettings()
  const language = useLanguage()
  const fields = ["nickname", "occupation"] as const
  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("settings.expanded.personalization")}</h2>
        <p class="settings-v2-subtitle">{language.t("settings.personalization.description")}</p>
      </div>
      <div class="settings-v2-tab-body">
        <SettingsListV2>
          <SettingsRowV2
            title={language.t("settings.personalization.enabled")}
            description={language.t("settings.personalization.enabled.description")}
          >
            <Switch
              aria-label={language.t("settings.personalization.enabled")}
              checked={settings.personalization.current().enabled}
              onChange={(value) => settings.personalization.set("enabled", value)}
            />
          </SettingsRowV2>
        </SettingsListV2>
        <div class="settings-v2-section">
          <h3 class="settings-v2-section-title">{language.t("settings.personalization.about")}</h3>
          <SettingsListV2>
            <For each={fields}>
              {(field) => (
                <SettingsRowV2 title={language.t(`settings.personalization.${field}`)} description="">
                  <TextInputV2
                    appearance="base"
                    class="w-full sm:w-[260px]"
                    maxlength={200}
                    aria-label={language.t(`settings.personalization.${field}`)}
                    placeholder={language.t(`settings.personalization.${field}.placeholder`)}
                    value={settings.personalization.current()[field]}
                    onInput={(event) => settings.personalization.set(field, event.currentTarget.value)}
                  />
                </SettingsRowV2>
              )}
            </For>
          </SettingsListV2>
          <label class="settings-v2-field">
            <span>{language.t("settings.personalization.more")}</span>
            <textarea
              maxlength={2000}
              rows={3}
              placeholder={language.t("settings.personalization.more.placeholder")}
              value={settings.personalization.current().about}
              onInput={(event) => settings.personalization.set("about", event.currentTarget.value)}
            />
          </label>
        </div>
        <SettingsListV2>
          <SettingsRowV2
            title={language.t("settings.personalization.style")}
            description={language.t("settings.personalization.style.description")}
          >
            <SelectV2
              appearance="inline"
              options={["default", "friendly", "pragmatic", "professional"] as const}
              current={settings.personalization.current().style}
              label={(value) => language.t(`settings.personalization.style.${value}`)}
              onSelect={(value) => value && settings.personalization.set("style", value)}
            />
          </SettingsRowV2>
          <SettingsRowV2
            title={language.t("settings.personalization.detail")}
            description={language.t("settings.personalization.detail.description")}
          >
            <SelectV2
              appearance="inline"
              options={["default", "concise", "detailed"] as const}
              current={settings.personalization.current().detail}
              label={(value) => language.t(`settings.personalization.detail.${value}`)}
              onSelect={(value) => value && settings.personalization.set("detail", value)}
            />
          </SettingsRowV2>
        </SettingsListV2>
        <label class="settings-v2-field">
          <span>{language.t("settings.personalization.instructions")}</span>
          <span class="settings-v2-note">{language.t("settings.personalization.instructions.description")}</span>
          <textarea
            maxlength={6000}
            rows={6}
            placeholder={language.t("settings.personalization.instructions.placeholder")}
            value={settings.personalization.current().instructions}
            onInput={(event) => settings.personalization.set("instructions", event.currentTarget.value)}
          />
        </label>
        <p class="settings-v2-note">{language.t("settings.personalization.saved")}</p>
        <SettingsListV2>
          <SettingsRowV2
            title={language.t("settings.personalization.reset")}
            description={language.t("settings.personalization.reset.description")}
          >
            <ButtonV2
              variant="neutral"
              onClick={() => {
                if (window.confirm(language.t("settings.personalization.confirm"))) settings.personalization.reset()
              }}
            >
              {language.t("settings.personalization.reset")}
            </ButtonV2>
          </SettingsRowV2>
        </SettingsListV2>
      </div>
    </>
  )
}
