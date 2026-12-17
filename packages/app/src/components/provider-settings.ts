import { useQuery, useQueryClient } from "@tanstack/solid-query"
import type { Provider } from "@trapgaint-ai/sdk/v2/client"
import { type Accessor, createMemo, createSignal } from "solid-js"
import { useLanguage } from "@/context/language"
import { useServerProtocol, useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { showToast } from "@/utils/toast"
import { providerAccessPatch, disconnectAction } from "./provider-access"

export function useProviderSettings(directory?: Accessor<string | undefined>) {
  const sdk = useServerSDK()
  const protocol = useServerProtocol()
  const sync = useServerSync()
  const cache = useQueryClient()
  const language = useLanguage()
  const [busy, setBusy] = createSignal(false)
  const connections = useQuery(() => {
    const client = sdk()
    const path = directory?.()
    const location = path ? { directory: path } : undefined
    return {
      // Keep these in the same refresh group as the catalog when connections change.
      queryKey: [client.scope, path ?? null, "providers", "connections"],
      enabled: protocol() === "v2",
      retry: false,
      gcTime: 0,
      queryFn: async () => {
        const [providers, integrations] = await Promise.all([
          client.api.provider.list({ location }),
          client.api.integration.list({ location }),
        ])
        const byID = new Map(integrations.data.map((item) => [item.id, item.connections]))
        return new Map(providers.data.map((item) => [item.id, byID.get(item.integrationID ?? item.id)]))
      },
    }
  })
  const credential = (id: string) => {
    if (protocol() !== "v2" || connections.isError) return
    const list = connections.data?.get(id)
    // Removing one credential would leave a mixed or multi-account provider connected.
    if (list?.length === 1 && list[0].type === "credential") return list[0].id
  }
  const disabled = createMemo(() => {
    if (protocol() !== "v1") return []
    const config = sync().data.config
    return Array.from(new Set(config.disabled_providers), (id) => ({ id, name: config.provider?.[id]?.name ?? id }))
  })

  const type = (item: Provider) => {
    if (protocol() === "v2" && connections.data?.get(item.id)?.[0]?.type === "env")
      return language.t("settings.providers.tag.environment")
    if (item.source === "env") return language.t("settings.providers.tag.environment")
    if (item.source === "api") return language.t("provider.connect.method.apiKey")
    if (item.source === "custom" || disconnectAction(item, sync().data.config) === "remove-and-disable")
      return language.t("settings.providers.tag.custom")
    if (item.source === "config") return language.t("settings.providers.tag.config")
    return language.t("settings.providers.tag.other")
  }

  const change = async (item: Pick<Provider, "id" | "name"> & { source?: Provider["source"] }) => {
    const server = sync()
    const client = sdk().client
    const action = item.source ? disconnectAction({ id: item.id, source: item.source }, server.data.config) : "enable"
    if (protocol() !== "v1") {
      const credentialID = credential(item.id)
      if (!item.source || !credentialID) return
      const path = directory?.()
      await sdk().api.credential.remove({ credentialID, location: path ? { directory: path } : undefined })
    } else if (action === "remove") {
      await client.auth.remove({ providerID: item.id }, { throwOnError: true })
      await client.global.dispose({ throwOnError: true })
    } else {
      // The server replaces this array. Read the latest value before changing just one entry.
      const config = await client.global.config.get({ throwOnError: true })
      if (action === "remove-and-disable") await client.auth.remove({ providerID: item.id }, { throwOnError: true })
      await server.updateConfig(providerAccessPatch(config.data.disabled_providers, item.id, action === "enable"))
      await cache.invalidateQueries({ queryKey: server.queryOptions.globalConfig().queryKey })
    }
    await server.refreshProviders({ throwOnError: true })
    showToast({
      variant: "success",
      icon: "circle-check",
      title: language.t(
        action === "enable" ? "settings.providers.enabled" : "provider.disconnect.toast.disconnected.title",
        {
          provider: item.name,
        },
      ),
      description:
        action === "enable"
          ? undefined
          : item.source === "env"
            ? language.t("settings.providers.environmentDisabled")
            : language.t("provider.disconnect.toast.disconnected.description", { provider: item.name }),
    })
  }

  return {
    type,
    protocol,
    sync,
    busy,
    disabled,
    canDisconnect: (item: Provider) => protocol() === "v1" || !!credential(item.id),
    change: (item: Parameters<typeof change>[0]) => {
      if (busy()) return
      setBusy(true)
      void change(item)
        .catch((err: unknown) => {
          const description = err instanceof Error ? err.message : String(err)
          showToast({ variant: "error", title: language.t("common.requestFailed"), description })
        })
        .finally(() => setBusy(false))
    },
  }
}
