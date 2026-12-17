import { lazy, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import "./agent-pages.css"

const Marketplace = lazy(async () => {
  const { Marketplace } = await import("./marketplace")
  return { default: Marketplace }
})

export type AgentPage = "automations" | "customize"

export function AgentPages(props: { page: AgentPage; directory?: string; openSettings: () => void }) {
  return (
    <Show when={props.page === "customize"} fallback={<Automations />}>
      <Marketplace directory={props.directory} openSettings={props.openSettings} />
    </Show>
  )
}

function Automations() {
  const language = useLanguage()
  const platform = usePlatform()
  const [state, setState] = createStore({ details: false })
  return (
    <section class="wb-page" aria-label={language.t("workbench.automations")}>
      <div class="wb-automations">
        <h1>{language.t("workbench.automations")}</h1>
        <p>{language.t("workbench.automations.intro")}</p>
        <div class="wb-automation-card">
          <div class="wb-automation-art" aria-hidden="true">
            <div>
              {["robot", "history", "git-pull-request"].map((icon) => (
                <span>
                  <i class={"codicon codicon-" + icon} />
                  <b />
                </span>
              ))}
            </div>
          </div>
          <div class="wb-automation-copy">
            <h2>{language.t("workbench.automations.heading")}</h2>
            <ul>
              <li>{language.t("workbench.automations.prompts")}</li>
              <li>{language.t("workbench.automations.runtime")}</li>
            </ul>
            <button
              type="button"
              class="wb-upgrade"
              onClick={() => platform.openExternal("https://trapgaint.bond/automations")}
            >
              {language.t("workbench.automations.learn")}
            </button>
            <button
              type="button"
              aria-expanded={state.details}
              onClick={() => setState("details", !state.details)}
            >
              {language.t("workbench.automations.resume")}
            </button>
            <Show when={state.details}>
              <p role="status">{language.t("workbench.automations.details")}</p>
            </Show>
          </div>
        </div>
      </div>
    </section>
  )
}
