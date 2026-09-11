import { useServer, useSettings, useTabs } from "@trapgaint-ai/app"
import { onMount } from "solid-js"

/* Classifies the install before the app is shown: whether this user predates the new layout, and
   which agents they should see. Both answers have to land before the interface renders, so the
   caller gates its startup on `onLoaded` — it resolves on every path, including failure, or the
   app would never come up. */
export function DesktopInstallState(props: { onLoaded: () => void }) {
  const server = useServer()
  const settings = useSettings()
  const tabs = useTabs()

  onMount(() => {
    void classifyInstall().finally(props.onLoaded)
  })

  async function classifyInstall() {
    try {
      await Promise.all(
        [server.ready.promise, tabs.ready.promise, tabs.recentReady.promise].map((p) => p ?? Promise.resolve()),
      )
      const existingInstall = await window.api.isOldLayoutEligible()
      settings.general.setOldLayoutEligible(existingInstall)
      settings.general.initializeAgentVisibility(existingInstall)
    } catch (error) {
      console.error("[desktop-install-state] install classification failed", error)
    }
  }

  return null
}
