import { Component, createMemo, createSignal, Show, startTransition } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { Dialog, DialogHeader } from "@trapgaint-ai/ui/v2/dialog-v2"
import { TabsV2 } from "@trapgaint-ai/ui/v2/tabs-v2"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Icon } from "@trapgaint-ai/ui/icon"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { SettingsGeneralV2 } from "./general"
import { SettingsKeybinds } from "../settings-keybinds"
import { SettingsProvidersV2 } from "./providers"
import { SettingsModelsV2 } from "./models"
import "./settings-v2.css"
import { SettingsServersV2 } from "./servers"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { useLayout } from "@/context/layout"
import { useTabs } from "@/context/tabs"
import { useServerSync } from "@/context/server-sync"

export const DialogSettings: Component<{
  sessionID?: string
  defaultValue?: string
}> = (props) => {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  const layout = useLayout()
  const tabs = useTabs()
  const serverSync = useServerSync()
  const [tab, setTab] = createSignal(props.defaultValue ?? "providers")
  /* The same breakpoint the sheet geometry uses (packages/ui/src/v2/components/dialog-v2.css). Below
     it the dialog fills the width of the screen, so the overlay left to tap is a strip along the top —
     a phone needs a close button, and every other shell already has one thing or another to press
     Escape with. Rendering it off a media query rather than hiding it in CSS keeps the desktop dialog
     exactly as it was: no header, no button, nothing in the accessibility tree that is not on screen. */
  const compact = createMediaQuery("(max-width: 767px)")
  const directory = createMemo(() => {
    const route = layout.route()
    if (route.type === "dir-new-sesssion") return route.dir
    if (route.type === "draft") {
      const draft = tabs.store.find((item) => item.type === "draft" && item.draftID === route.draftID)
      return draft?.type === "draft" ? draft.directory : undefined
    }
    if (route.type === "session") return serverSync().session.get(route.sessionId)?.directory
    return undefined
  })

  const showProviders = () => {
    void dialog.show(() => <DialogSettings sessionID={props.sessionID} defaultValue="providers" />)
  }

  return (
    <Dialog size="x-large" variant="settings" sheet class="settings-v2-dialog">
      <TabsV2
        orientation="vertical"
        variant="settings"
        value={tab()}
        onChange={(value) => void startTransition(() => setTab(value))}
        class="settings-v2"
      >
        {/* On a phone this is the sheet's top strip: the triggers laid out in a row that scrolls
            sideways, with the close button parked at the end of it. Anywhere wider it is
            `display: contents`, so the list is still the tabs' own first child and the two-column
            desktop dialog is byte-for-byte the layout it always was. */}
        <div class="settings-v2-nav-bar">
          <TabsV2.List>
            <div class="settings-v2-nav">
              <div class="settings-v2-nav-sections">
                <div class="settings-v2-nav-section pt-8">
                  <Show when={!compact()}>
                    <div class="mb-3 px-1">
                      <ButtonV2
                        size="normal"
                        variant="ghost-muted"
                        icon="arrow-left"
                        onClick={() => dialog.close()}
                      >
                        {language.t("common.back")}
                      </ButtonV2>
                    </div>
                  </Show>
                  <div class="settings-v2-nav-items">
                    <TabsV2.Trigger value="providers">
                      <Icon name="providers" />
                      {language.t("settings.providers.title")}
                    </TabsV2.Trigger>
                  </div>
                </div>
              </div>
              <div class="settings-v2-nav-footer">
                <span>{language.t("app.name.desktop")}</span>
                <span>v{platform.version}</span>
              </div>
            </div>
          </TabsV2.List>
          <Show when={compact()}>
            <DialogHeader closeLabel={language.t("common.close")} />
          </Show>
        </div>
        <TabsV2.Content value="general" class="settings-v2-panel">
          <SettingsGeneralV2 sessionID={props.sessionID} />
        </TabsV2.Content>
        <TabsV2.Content value="shortcuts" class="settings-v2-panel">
          <SettingsKeybinds v2 />
        </TabsV2.Content>
        <TabsV2.Content value="servers" class="settings-v2-panel">
          <SettingsServersV2 />
        </TabsV2.Content>
        <TabsV2.Content value="providers" class="settings-v2-panel">
          <SettingsProvidersV2 directory={directory} onBack={showProviders} />
        </TabsV2.Content>
        <TabsV2.Content value="models" class="settings-v2-panel">
          <SettingsModelsV2 />
        </TabsV2.Content>
      </TabsV2>
    </Dialog>
  )
}
