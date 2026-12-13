import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { SelectV2 } from "@trapgaint-ai/ui/v2/select-v2"
import { TextInputV2 } from "@trapgaint-ai/ui/v2/text-input-v2"
import { createResource, For, Match, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { ServerConnection } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { showToast } from "@/utils/toast"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import "./personalization.css"

const styles = ["default", "professional", "friendly", "candid", "quirky", "efficient", "nerdy", "cynical"] as const
const empty = {
  baseStyleAndTone: "default" as (typeof styles)[number],
  nickname: "",
  occupation: "",
  moreAboutYou: "",
  customInstructions: "",
}

function readProfile(raw: string | null) {
  const data: unknown = JSON.parse(raw ?? "{}")
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid profile")
  for (const [key, value] of Object.entries(data)) {
    if (!Object.hasOwn(empty, key) || typeof value !== "string") throw new Error("Unexpected profile field")
    if (key === "baseStyleAndTone" && !styles.some((style) => style === value)) throw new Error("Unknown style")
  }
  return { ...empty, ...data }
}

function encodeProfile(profile: typeof empty) {
  const values = Object.entries(profile).filter(
    ([key, value]) => value.trim() && !(key === "baseStyleAndTone" && value === "default"),
  )
  return values.length ? JSON.stringify(Object.fromEntries(values), null, 2) + "\n" : null
}

export function SettingsPersonalizationV2() {
  const platform = usePlatform()
  const sdk = useServerSDK()
  const language = useLanguage()
  const local = () => ServerConnection.builtin(sdk().server)
  const [result, { refetch, mutate }] = createResource(
    () => local() && platform.personalInstructions?.read && platform.personalInstructions,
    (api) =>
      api
        .read()
        .then((raw) => ({ raw, profile: readProfile(raw) }))
        .catch(() => null),
  )
  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("workbench.settings.personalization")}</h2>
      </div>
      <div class="settings-v2-tab-body">
        <Switch>
          <Match when={!platform.personalInstructions?.read}>
            <p class="settings-v2-profile-note">
              {language.t(
                platform.platform === "desktop"
                  ? "settings.personalization.reopen"
                  : "settings.personalization.unavailable",
              )}
            </p>
          </Match>
          <Match when={!local()}>
            <p class="settings-v2-profile-note">{language.t("settings.personalization.localOnly")}</p>
          </Match>
          <Match when={result.loading}>
            <p role="status">{language.t("common.loading")}</p>
          </Match>
          <Match when={result()} keyed>
            {(saved) => {
              const [profile, setProfile] = createStore({ ...saved.profile })
              const [state, setState] = createStore({ saving: false, conflict: false })
              const save = async (event: SubmitEvent) => {
                event.preventDefault()
                const api = platform.personalInstructions
                if (!local() || !api || state.saving || state.conflict) return
                const next = encodeProfile(profile)
                setState("saving", true)
                await api
                  .write(saved.raw, next)
                  .then((updated) => {
                    if (!updated) {
                      setState("conflict", true)
                      return
                    }
                    mutate({ raw: next, profile: readProfile(next) })
                    showToast({ variant: "success", title: language.t("settings.personalization.saved") })
                  })
                  .catch(() => showToast({ variant: "error", title: language.t("settings.personalization.saveError") }))
                  .finally(() => setState("saving", false))
              }
              return (
                <form class="settings-v2-profile" onSubmit={save}>
                  <SettingsListV2>
                    <SettingsRowV2
                      title={language.t("settings.personalization.style")}
                      description={language.t("settings.personalization.styleDescription")}
                    >
                      <SelectV2
                        modal
                        appearance="inline"
                        disabled={state.saving}
                        options={[...styles]}
                        current={profile.baseStyleAndTone}
                        label={(style) => language.t(`settings.personalization.style.${style}`)}
                        aria-label={language.t("settings.personalization.style")}
                        onSelect={(style) => style && setProfile("baseStyleAndTone", style)}
                      />
                    </SettingsRowV2>
                  </SettingsListV2>
                  <label class="settings-v2-profile-field">
                    <span>{language.t("settings.personalization.instructions")}</span>
                    <textarea
                      disabled={state.saving}
                      rows={3}
                      value={profile.customInstructions}
                      onInput={(event) => setProfile("customInstructions", event.currentTarget.value)}
                      placeholder={language.t("settings.personalization.instructionsHint")}
                    />
                  </label>
                  <section class="settings-v2-section">
                    <h3 class="settings-v2-section-title">{language.t("settings.personalization.about")}</h3>
                    <For each={["nickname", "occupation"] as const}>
                      {(key) => (
                        <label class="settings-v2-profile-field">
                          <span>{language.t(`settings.personalization.${key}`)}</span>
                          <TextInputV2
                            disabled={state.saving}
                            value={profile[key]}
                            placeholder={language.t(`settings.personalization.${key}Hint`)}
                            onInput={(event) => setProfile(key, event.currentTarget.value)}
                          />
                        </label>
                      )}
                    </For>
                    <label class="settings-v2-profile-field">
                      <span>{language.t("settings.personalization.interests")}</span>
                      <textarea
                        disabled={state.saving}
                        rows={3}
                        value={profile.moreAboutYou}
                        onInput={(event) => setProfile("moreAboutYou", event.currentTarget.value)}
                        placeholder={language.t("settings.personalization.interestsHint")}
                      />
                    </label>
                  </section>
                  <p class="settings-v2-profile-note">{language.t("settings.personalization.scope")}</p>
                  <Switch
                    fallback={
                      <ButtonV2
                        variant="contrast"
                        type="submit"
                        disabled={state.saving || encodeProfile(profile) === encodeProfile(saved.profile)}
                      >
                        {language.t("common.save")}
                      </ButtonV2>
                    }
                  >
                    <Match when={state.conflict}>
                      <p role="alert" class="settings-v2-profile-note">
                        {language.t("settings.personalization.conflict")}
                      </p>
                      <ButtonV2 type="button" variant="outline" onClick={() => void refetch()}>
                        {language.t("settings.personalization.reload")}
                      </ButtonV2>
                    </Match>
                  </Switch>
                </form>
              )
            }}
          </Match>
          <Match when={result() === null}>
            <p role="alert" class="settings-v2-profile-note">
              {language.t("settings.personalization.readError")}
            </p>
            <ButtonV2 type="button" variant="outline" onClick={() => void refetch()}>
              {language.t("settings.personalization.reload")}
            </ButtonV2>
          </Match>
        </Switch>
      </div>
    </>
  )
}
