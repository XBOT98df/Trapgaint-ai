import { useQueryClient } from "@tanstack/solid-query"
import { Spinner } from "@trapgaint-ai/ui/spinner"
import { onCleanup, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { pulseID } from "@/hooks/provider-catalog"
import { pulseLogin, pulseOrigin } from "@/utils/pulse"
import "./pulse-sign-in.css"

export function PulseSignIn(props: { onSkip?: () => void; directory?: string }) {
  const server = useServer()
  const sdk = useServerSDK()
  const sync = useServerSync()
  const language = useLanguage()
  const platform = usePlatform()
  const cache = useQueryClient()
  const [state, setState] = createStore<{
    busy: boolean
    copied: boolean
    attempt?: ReturnType<typeof pulseLogin>
    failure?: "pulse.loginFailed" | "pulse.loginUnsupported" | "pulse.loginUnavailable"
  }>({ busy: false, copied: false })
  const preview = () => {
    const provider = sync().data.provider.all.get(pulseID)
    const url = Object.values(provider?.models ?? {})[0]?.api.url
    return url && pulseOrigin(url)?.startsWith("http://")
  }
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())

  async function start(flow: "login" | "signup") {
    if (state.busy || !server.isLocal()) return
    setState({ busy: true, failure: undefined, copied: false })
    const client = sdk()
    const current = () => !lifetime.signal.aborted && client.scope === sdk().scope
    const location = props.directory ? { directory: props.directory } : undefined
    const target = { integrationID: pulseID, location }
    try {
      const integration = await client.api.integration.get(target)
      const method = integration.data?.methods.find((value) => value.type === "oauth")
      if (!current()) return
      if (!method) {
        setState("failure", "pulse.loginUnsupported")
        return
      }
      const result = await client.api.integration.oauth.connect({ ...target, methodID: method.id, inputs: { flow } })
      if (!current()) return
      const login = pulseLogin(result.data.url)
      if (!login || result.data.mode !== "auto") throw new Error()
      setState("attempt", login)
      platform.openExternal(login.url)
      while (current() && Date.now() < new Date(result.data.time.expires).getTime()) {
        const status = await client.api.integration.oauth.status({ ...target, attemptID: result.data.attemptID })
        if (!current()) return
        if (status.data.status === "complete") {
          await sync().refreshProviders({ throwOnError: true })
          await cache.invalidateQueries({ queryKey: [client.scope, "pulse"] })
          return
        }
        if (status.data.status !== "pending") break
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      throw new Error()
    } catch {
      if (current()) setState("failure", state.attempt ? "pulse.loginFailed" : "pulse.loginUnavailable")
    } finally {
      if (current()) setState({ busy: false, attempt: undefined })
    }
  }

  return (
    <div class="tg-sign-in" aria-busy={state.busy}>
      <Show when={preview()}>
        <small>{language.t("pulse.localTest")}</small>
      </Show>
      <Show when={state.failure}>{(key) => <p role="alert">{language.t(key())}</p>}</Show>
      <Show when={state.attempt} fallback={
        <>
          <button type="button" class="tg-login" disabled={state.busy} onClick={() => void start("login")}>
            {state.busy ? language.t("common.loading") : language.t("pulse.login")}
          </button>
          <Show when={props.onSkip}>
            <button type="button" class="tg-signup" disabled={state.busy} onClick={() => void start("signup")}>
              {language.t("pulse.signup")}
            </button>
            <button type="button" class="tg-skip" disabled={state.busy} onClick={props.onSkip}>
              {language.t("pulse.skip")}
            </button>
          </Show>
        </>
      }>
        {(login) => (
          <>
            <div class="tg-verify" role="status"><Spinner />{language.t("pulse.confirm")}<strong>{login().code}</strong></div>
            <button type="button" class="tg-login" onClick={() => platform.openExternal(login().url)}>
              {language.t("pulse.reopen")}
            </button>
            <button type="button" class="tg-skip" onClick={() => {
              void navigator.clipboard.writeText(login().url).then(() => setState("copied", true), () => setState("copied", false))
            }}>
              {language.t(state.copied ? "pulse.copied" : "pulse.copy")}
            </button>
          </>
        )}
      </Show>
    </div>
  )
}
