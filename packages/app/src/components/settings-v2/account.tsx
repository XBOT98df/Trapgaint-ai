import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import type { ExperimentalConsoleListOrgsResponse } from "@trapgaint-ai/sdk/v2"
import { Tag } from "@trapgaint-ai/ui/v2/badge-v2"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { For, Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { showToast } from "@/utils/toast"
import { SettingsListV2 } from "./parts/list"
import { SettingsRowV2 } from "./parts/row"
import { PulseAccount } from "./pulse-account"

export function SettingsAccountV2(props: { directory?: string; onProviders: () => void }) {
  const language = useLanguage()
  const sdk = useServerSDK()
  const sync = useServerSync()
  const cache = useQueryClient()
  const orgs = useQuery(() => {
    const server = sdk()
    const directory = props.directory
    return {
      queryKey: [server.scope, "consoleOrgs"],
      enabled: server.protocolKind() === "v1",
      retry: false,
      refetchOnMount: "always" as const,
      queryFn: async ({ signal }) => {
        const result = await server.client.experimental.console.listOrgs({ directory }, { signal, throwOnError: true })
        return result.data.orgs
      },
    }
  })
  const select = useMutation(() => {
    const server = sdk()
    const directory = props.directory
    const providers = sync()
    return {
      scope: { id: `console-org:${server.scope}` },
      mutationFn: async (org: ExperimentalConsoleListOrgsResponse["orgs"][number]) => {
        const result = await server.client.experimental.console.switchOrg(
          { directory, accountID: org.accountID, orgID: org.orgID },
          { throwOnError: true },
        )
        if (!result.data) throw new Error(language.t("settings.account.switchError"))
        await Promise.all([
          cache.invalidateQueries({ queryKey: [server.scope, "consoleOrgs"] }),
          server.client.instance
            .dispose({ directory }, { throwOnError: true })
            .then(() => providers.refreshProviders({ throwOnError: true }))
            .catch(() => showToast({ variant: "error", title: language.t("settings.account.refreshError") })),
        ])
      },
      onError: () => showToast({ variant: "error", title: language.t("settings.account.switchError") }),
    }
  })

  return (
    <>
      <div class="settings-v2-tab-header">
        <h2 class="settings-v2-tab-title">{language.t("settings.account.title")}</h2>
      </div>
      <div class="settings-v2-tab-body">
        <PulseAccount directory={props.directory} />
        <Show when={sdk().protocolKind() === "v1"}>
          <section class="settings-v2-section">
            <h3 class="settings-v2-section-title">{language.t("settings.account.organizations")}</h3>
            <SettingsListV2>
              <Switch>
                <Match when={orgs.isPending}>
                  <p class="wb-settings-empty" role="status">
                    {language.t("common.loading")}
                  </p>
                </Match>
                <Match when={orgs.isError}>
                  <div class="wb-settings-empty">
                    <span role="status">{language.t("settings.account.loadError")}</span>
                    <ButtonV2
                      type="button"
                      variant="outline"
                      disabled={orgs.isFetching}
                      onClick={() => void orgs.refetch()}
                    >
                      {language.t("settings.account.retry")}
                    </ButtonV2>
                  </div>
                </Match>
                <Match when={orgs.data}>
                  {(items) => (
                    <For
                      each={items()}
                      fallback={<p class="wb-settings-empty">{language.t("settings.account.empty")}</p>}
                    >
                      {(org) => (
                        <SettingsRowV2
                          title={org.orgName}
                          description={<span class="break-all">{org.accountEmail}</span>}
                        >
                          <Show
                            when={org.active}
                            fallback={
                              <ButtonV2
                                type="button"
                                variant="outline"
                                disabled={select.isPending}
                                aria-label={language.t("settings.account.switchTo", {
                                  organization: org.orgName,
                                  account: org.accountEmail,
                                })}
                                onClick={() => select.mutate(org)}
                              >
                                {language.t("settings.account.switch")}
                              </ButtonV2>
                            }
                          >
                            <Tag>{language.t("settings.account.active")}</Tag>
                          </Show>
                        </SettingsRowV2>
                      )}
                    </For>
                  )}
                </Match>
              </Switch>
            </SettingsListV2>
          </section>
        </Show>
        <SettingsListV2>
          <SettingsRowV2
            title={language.t("settings.account.providers")}
            description={language.t("settings.account.providersHint")}
          >
            <ButtonV2 type="button" variant="outline" onClick={props.onProviders}>
              {language.t("settings.account.manageProviders")}
            </ButtonV2>
          </SettingsRowV2>
        </SettingsListV2>
      </div>
    </>
  )
}
