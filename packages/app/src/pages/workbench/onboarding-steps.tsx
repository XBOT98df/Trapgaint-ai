import { Mark } from "@trapgaint-ai/ui/logo"
import { ProviderIcon } from "@trapgaint-ai/ui/provider-icon"
import { createEffect, For, Match, on, onCleanup, Show, Switch } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { PulseSignIn } from "@/components/pulse-sign-in"
import { pulseID } from "@/hooks/provider-catalog"

const steps = ["welcome", "providers", "sharing"] as const
const choices = ["manual", "disabled"] as const
type Choice = (typeof choices)[number]

export function OnboardingSteps(props: {
  signIn?: boolean
  providers: { id: string; name: string; connected: boolean }[]
  connect: (id?: string, onConnected?: () => void) => void
  sharing?: Choice | "auto"
  save: (value: Choice) => Promise<void>
  finish: () => void
}) {
  const platform = usePlatform()
  const language = useLanguage()
  const [state, setState] = createStore({
    index: 0,
    furthest: 0,
    choice: undefined as Choice | undefined,
    saving: false,
    failed: false,
  })
  const step = () => steps[state.index]
  const selected = () => state.choice ?? props.sharing
  let panel: HTMLElement | undefined
  const move = (index: number) => {
    if (state.saving || index < 0 || index >= steps.length) return
    setState({ index, furthest: Math.max(index, state.furthest), failed: false })
    panel?.scrollTo(0, 0)
    panel?.querySelector("h1")?.focus({ preventScroll: true })
  }
  // Connecting Pulse unmounts the sign-in controls during the provider refresh.
  createEffect(
    on(
      () => step() === "welcome" && props.signIn,
      (visible, previous) => {
        if (!previous || visible || step() !== "welcome") return
        if (!props.providers.some((provider) => provider.id === pulseID && provider.connected)) return
        if (props.sharing) return move(2)
        props.finish()
      },
    ),
  )
  if (platform.onSystemBack) {
    onCleanup(
      platform.onSystemBack(() => {
        if (state.index === 0) return false
        move(state.index - 1)
        return true
      }),
    )
  }
  const next = async () => {
    if (state.saving) return
    if (step() === "welcome") return move(1)
    if (step() === "providers" && props.sharing) return move(2)
    if (step() !== "sharing" || !state.choice || state.choice === props.sharing) return props.finish()
    setState({ saving: true, failed: false })
    await props.save(state.choice).then(props.finish, () => setState({ saving: false, failed: true }))
  }
  const title = () => {
    if (step() === "welcome") return language.t("workbench.onboarding.start")
    if (step() === "providers" && props.sharing) return language.t("common.continue")
    return language.t("workbench.onboarding.finish")
  }

  return (
    <div class="wb-onboarding" data-step={step()} data-platform={platform.os}>
      <nav
        data-tauri-drag-region
        style={{
          "padding-left":
            platform.os === "macos" && !platform.windowFullscreen?.()
              ? 86 / (platform.webviewZoom?.() || 1) + "px"
              : undefined,
        }}
      >
        <button
          type="button"
          aria-label={language.t("common.goBack")}
          disabled={state.index === 0 || state.saving}
          onClick={() => move(state.index - 1)}
        >
          <span aria-hidden="true" class="codicon codicon-arrow-left" />
        </button>
        <button
          type="button"
          aria-label={language.t("common.goForward")}
          disabled={state.index >= state.furthest || state.saving}
          onClick={() => move(state.index + 1)}
        >
          <span aria-hidden="true" class="codicon codicon-arrow-right" />
        </button>
      </nav>
      <main ref={panel}>
        <section aria-labelledby="wb-onboarding-title">
          <Switch>
            <Match when={step() === "welcome"}>
              <header class="wb-onboarding-welcome">
                <Mark fill="currentColor" />
                <h1 id="wb-onboarding-title" tabIndex={-1}>
                  {language.t("workbench.brand")}
                </h1>
                <p>{language.t("workbench.onboarding.welcome")}</p>
              </header>
            </Match>
            <Match when={step() === "providers"}>
              <header>
                <h1 id="wb-onboarding-title" tabIndex={-1}>
                  {language.t("workbench.onboarding.providers")}
                </h1>
              </header>
              <div class="wb-onboarding-providers">
                <For each={props.providers} fallback={<p>{language.t("workbench.onboarding.empty")}</p>}>
                  {(provider) => (
                    <article>
                      <ProviderIcon id={provider.id} aria-hidden="true" />
                      <div>
                        <h2 title={provider.name}>{provider.name}</h2>
                        <Show when={providerDescription(provider.id)}>{(key) => <p>{language.t(key())}</p>}</Show>
                      </div>
                      <button
                        type="button"
                        data-provider-id={provider.id}
                        disabled={provider.connected}
                        aria-label={language.t(
                          provider.connected ? "provider.connect.toast.connected.title" : "workbench.onboarding.add",
                          { provider: provider.name },
                        )}
                        onClick={() => props.connect(provider.id)}
                      >
                        {language.t(provider.connected ? "workbench.onboarding.added" : "workbench.customize.add")}
                      </button>
                    </article>
                  )}
                </For>
              </div>
            </Match>
            <Match when={step() === "sharing"}>
              <header>
                <h1 id="wb-onboarding-title" tabIndex={-1}>
                  {language.t("workbench.onboarding.sharing")}
                </h1>
                <p>{language.t("workbench.onboarding.sharingHint")}</p>
              </header>
              <fieldset disabled={state.saving} aria-labelledby="wb-onboarding-title">
                <For each={choices}>
                  {(choice) => (
                    <label>
                      <input
                        type="radio"
                        name="sharing"
                        value={choice}
                        checked={selected() === choice}
                        onChange={() => setState({ choice, failed: false })}
                      />
                      <span
                        aria-hidden="true"
                        class={choice === "manual" ? "codicon codicon-link" : "codicon codicon-lock"}
                      />
                      <strong>
                        {language.t(
                          choice === "manual"
                            ? "settings.dataControls.sharing.manual"
                            : "settings.dataControls.sharing.disabled",
                        )}
                      </strong>
                      <span>
                        {language.t(
                          choice === "manual" ? "workbench.onboarding.manual" : "workbench.onboarding.disabled",
                        )}
                      </span>
                    </label>
                  )}
                </For>
              </fieldset>
            </Match>
          </Switch>
          <footer>
            <Show when={step() === "welcome" && props.signIn}>
              <PulseSignIn onSkip={() => move(1)} />
            </Show>
            <Show when={step() !== "welcome" || !props.signIn}>
            <Show when={step() === "sharing" && props.sharing === "auto"}>
              <p>{language.t("workbench.onboarding.automatic")}</p>
            </Show>
            <Show when={state.failed}>
              <p role="alert">{language.t("settings.dataControls.sharingError")}</p>
            </Show>
            <button
              type="button"
              class="wb-onboarding-primary"
              disabled={state.saving || (step() === "sharing" && selected() === "auto")}
              aria-busy={state.saving}
              onClick={next}
            >
              {state.saving ? language.t("common.loading") : title()}
            </button>
            <Show when={step() !== "sharing"}>
              <button
                type="button"
                class="wb-onboarding-secondary"
                onClick={() => props.connect(undefined, step() === "welcome" ? () => move(1) : undefined)}
              >
                {language.t(step() === "welcome" ? "command.provider.connect" : "workbench.onboarding.browse")}
              </button>
            </Show>
            <button type="button" class="wb-onboarding-skip" onClick={() => props.finish()} disabled={state.saving}>
              {language.t("workbench.onboarding.skip")}
            </button>
            </Show>
          </footer>
        </section>
      </main>
      <Show when={step() === "welcome"}>
        <div class="wb-onboarding-caption">{language.t(props.signIn ? "workbench.onboarding.pulse" : "workbench.onboarding.caption")}</div>
      </Show>
    </div>
  )
}

function providerDescription(id: string) {
  switch (id) {
    case "anthropic":
      return "dialog.provider.anthropic.note"
    case "github-copilot":
      return "dialog.provider.copilot.note"
    case "openai":
      return "dialog.provider.openai.note"
    case "google":
      return "dialog.provider.google.note"
    case "openrouter":
      return "dialog.provider.openrouter.note"
    case "vercel":
      return "dialog.provider.vercel.note"
  }
}
