import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { Mark } from "@trapgaint-ai/ui/logo"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServer } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { pulseID } from "@/hooks/provider-catalog"
import { pulseCredit, pulseOrigin } from "@/utils/pulse"
import { showToast } from "@/utils/toast"
import { PulseSignIn } from "../pulse-sign-in"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import "./pulse-account.css"

export function PulseAccount(props: { directory?: string }) {
  const language = useLanguage()
  const server = useServer()
  const sdk = useServerSDK()
  const sync = useServerSync()
  const cache = useQueryClient()
  const platform = usePlatform()
  const provider = () => sync().data.provider.all.get(pulseID)
  const connected = () => sync().data.provider.connected.includes(pulseID)
  const visible = () => server.isLocal() && !!provider()
  const legacy = () => sdk().protocolKind() === "v1"
  const dashboard = () => {
    const url = Object.values(provider()?.models ?? {})[0]?.api.url
    return (url && pulseOrigin(url) || "https://trapgaint.bond") + "/account"
  }
  const account = useQuery(() => {
    const client = sdk()
    return {
      queryKey: [client.scope, "pulse"],
      enabled: visible() && connected() && legacy(),
      retry: false,
      gcTime: 0,
      refetchInterval: 20000,
      refetchOnWindowFocus: "always" as const,
      queryFn: async ({ signal }) => (await client.client.global.pulse({ signal, throwOnError: true })).data,
    }
  })
  const balance = () => {
    const data = account.data
    if (data?.status === "connected" && !account.isError && connected()) return data
  }
  const disconnect = useMutation(() => {
    const client = sdk()
    const current = sync()
    return {
      mutationFn: async () => {
        if (client.protocolKind() === "v1") {
          await client.client.auth.remove({ providerID: pulseID }, { throwOnError: true })
        } else {
          const location = props.directory ? { directory: props.directory } : undefined
          const result = await client.api.integration.get({ integrationID: pulseID, location })
          for (const connection of result.data?.connections ?? []) {
            if (connection.type === "credential") await client.api.credential.remove({ credentialID: connection.id, location })
          }
        }
        await current.refreshProviders({ throwOnError: true })
        cache.removeQueries({ queryKey: [client.scope, "pulse"] })
      },
      onError: () => showToast({ variant: "error", title: language.t("pulse.signOutFailed") }),
    }
  })

  return (
    <Show when={visible()}>
      <section class="settings-v2-section tg-account">
        <h3 class="settings-v2-section-title"><Mark fill="currentColor" />{language.t("pulse.name")}</h3>
        <SettingsListV2>
          <Switch>
            <Match when={!connected() || account.data?.status === "expired" || account.data?.status === "signed_out"}>
              <SettingsRowV2 title={language.t("workbench.brand")} description={language.t(connected() ? "pulse.expired" : "pulse.disconnected")}>
                <PulseSignIn directory={props.directory} />
              </SettingsRowV2>
            </Match>
            <Match when={legacy() && account.isPending}>
              <p class="wb-settings-empty" role="status">{language.t("common.loading")}</p>
            </Match>
            <Match when={connected()}>
              <SettingsRowV2 title={balance()?.email ?? language.t("pulse.name")} description={language.t("pulse.reset")}>
                <ButtonV2 type="button" variant="outline" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>
                  {language.t("pulse.signOut")}
                </ButtonV2>
              </SettingsRowV2>
              <Show when={balance()} fallback={
                <Show when={legacy()}>
                  <div class="wb-settings-empty" role="status">
                    {language.t("pulse.unavailable")}
                    <ButtonV2 variant="outline" disabled={account.isFetching} onClick={() => void account.refetch()}>
                      {language.t("settings.account.retry")}
                    </ButtonV2>
                  </div>
                </Show>
              }>
                {(value) => (
                  <div class="tg-balance">
                    <div>
                      <strong>{language.t("pulse.left", { remaining: pulseCredit(value().remaining), allowance: pulseCredit(value().allowance) })}</strong>
                      <button type="button" aria-label={language.t("pulse.refresh")} disabled={account.isFetching} onClick={() => void account.refetch()}>
                        <span class="codicon codicon-refresh" aria-hidden="true" />
                      </button>
                    </div>
                    <meter min="0" max={value().allowance} value={value().remaining} aria-label={language.t("pulse.name")} />
                    <div>
                      <span>{language.t("pulse.used", { amount: pulseCredit(value().used) })}</span>
                      <Show when={value().held > 0}><span>{language.t("pulse.held", { amount: pulseCredit(value().held) })}</span></Show>
                    </div>
                  </div>
                )}
              </Show>
              <button type="button" class="tg-usage-link" onClick={() => platform.openExternal(dashboard())}>
                {language.t("pulse.view")}<span class="codicon codicon-link-external" aria-hidden="true" />
              </button>
            </Match>
          </Switch>
        </SettingsListV2>
      </section>
    </Show>
  )
}
