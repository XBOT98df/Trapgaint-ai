import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { createMemo } from "solid-js"
import { DialogConnectProvider, useProviderConnectController } from "@/components/dialog-connect-provider"
import { useServer } from "@/context/server"
import { useServerProtocol } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSettings } from "@/context/settings"
import { popularProviders } from "@/hooks/use-providers"
import { pulseID } from "@/hooks/provider-catalog"
import { ToastRegion } from "@/utils/toast"
import { OnboardingSteps } from "./onboarding-steps"
import "./onboarding.css"

export default function Onboarding() {
  const settings = useSettings()
  const dialog = useDialog()
  const server = useServer()
  const sync = useServerSync()
  const protocol = useServerProtocol()
  const queryClient = useQueryClient()
  const editable = () => server.isLocal() && protocol() === "v1"
  const config = useQuery(() => ({ ...sync().queryOptions.globalConfig(), enabled: editable() }))
  const sharing = () => {
    if (!editable() || !config.data) return
    return config.data.share ?? (config.data.autoshare ? "auto" : "manual")
  }
  const providers = createMemo(() => {
    const catalog = sync().data.provider
    return popularProviders.flatMap((id) => {
      const provider = catalog.all.get(id)
      if (!provider || sync().data.config.disabled_providers?.includes(id)) return []
      return [{ id, name: provider.name, connected: catalog.connected.includes(id) }]
    })
  })

  return (
    <>
      <OnboardingSteps
        signIn={server.isLocal() && providers().some((provider) => provider.id === pulseID && !provider.connected)}
        providers={providers()}
        connect={(id, onConnected) => {
          void dialog.show(() => {
            const controller = useProviderConnectController()
            controller.select(id)
            return (
              <DialogConnectProvider
                controller={controller}
                onComplete={() => {
                  dialog.close()
                  onConnected?.()
                }}
              />
            )
          })
        }}
        sharing={sharing()}
        save={async (share) => {
          if (!sharing()) return
          const current = sync()
          await current.updateConfig({ share })
          await queryClient.invalidateQueries({ queryKey: current.queryOptions.globalConfig().queryKey })
        }}
        finish={settings.onboarding.finish}
      />
      <ToastRegion v2 />
    </>
  )
}
