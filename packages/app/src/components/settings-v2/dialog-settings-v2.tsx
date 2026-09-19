import { Component, createMemo, For, Show, startTransition } from "solid-js"
import { createStore } from "solid-js/store"
import { SettingsPersonalizationV2 } from "./personalization"
import { SettingsDataV2 } from "./data"
import { SettingsDesktopV2 } from "./desktop"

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
import { SettingsCustomizationV2 } from "./customization"
import "./settings-v2.css"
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
  const [store, setStore] = createStore({
    tab: props.defaultValue === "servers" ? "general" : (props.defaultValue ?? "general"),
  })
  const groups = [
    {
      title: "settings.expanded.preferences",
      items: [
        { id: "general", label: "settings.tab.general", icon: "settings-gear" },
        { id: "customization", label: "settings.expanded.appearance", icon: "sliders" },
        { id: "personalization", label: "settings.expanded.personalization", icon: "brain" },
        { id: "notifications", label: "settings.expanded.notifications", icon: "notification" },
        { id: "shortcuts", label: "settings.tab.shortcuts", icon: "shortcut" },
      ],
    },
    {
      title: "settings.expanded.agent",
      items: [
        { id: "configuration", label: "settings.expanded.configuration", icon: "configuration" },
        { id: "providers", label: "settings.providers.title", icon: "providers" },
        { id: "models", label: "settings.models.title", icon: "models" },

      ],
    },
    {
      title: "settings.expanded.application",
      items: [
        { id: "desktop", label: "settings.expanded.desktop", icon: "desktop" },
        { id: "data", label: "settings.expanded.data", icon: "datacontrol" },
        { id: "about", label: "settings.expanded.about", icon: "about" },
      ],
    },
  ] as const
  const filtered = createMemo(() =>
    groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) => item.id !== "desktop" || platform.platform === "desktop"),
      }))
      .filter((group) => group.items.length > 0),
  )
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
        value={store.tab}
        onChange={(value) => void startTransition(() => setStore("tab", value))}
        class="settings-v2"
      >
        {/* On a phone this is the sheet's top strip: the triggers laid out in a row that scrolls
            sideways, with the close button parked at the end of it. Anywhere wider it is
            `display: contents`, so the list is still the tabs' own first child and the two-column
            desktop dialog is byte-for-byte the layout it always was. */}
        <div class="settings-v2-nav-bar">
          <TabsV2.List>
            <div class="settings-v2-nav">
              <div class="settings-v2-nav-top">
                <Show when={!compact()}>
                  <ButtonV2 size="normal" variant="ghost-muted" icon="arrow-left" onClick={() => dialog.close()}>
                    {language.t("common.back")}
                  </ButtonV2>
                  <h1 class="settings-v2-nav-title">{language.t("settings.expanded.title")}</h1>
                </Show>
              </div>
              <div class="settings-v2-nav-sections">
                <For each={filtered()}>
                  {(group) => (
                    <div class="settings-v2-nav-section">
                      <span class="settings-v2-nav-group">{language.t(group.title)}</span>
                      <div class="settings-v2-nav-items">
                        <For each={group.items}>
                          {(item) => (
                            <TabsV2.Trigger value={item.id}>
                              <Icon name={item.icon} />
                              {language.t(item.label)}
                            </TabsV2.Trigger>
                          )}
                        </For>
                      </div>
                    </div>
                  )}
                </For>
              </div>
              <div class="settings-v2-nav-footer">
                <Icon name="trap-logo" />
                <span>
                  {language.t("app.name.desktop")}
                  <Show when={platform.version}>
                    {" "}v{platform.version}
                  </Show>
                </span>
              </div>
            </div>
          </TabsV2.List>
          <Show when={compact()}>
            <DialogHeader closeLabel={language.t("common.close")} />
          </Show>
        </div>
        <TabsV2.Content value="customization" class="settings-v2-panel">
          <SettingsCustomizationV2 />
        </TabsV2.Content>
        <TabsV2.Content value="general" class="settings-v2-panel">
          <SettingsGeneralV2 sessionID={props.sessionID} section="general" />
        </TabsV2.Content>
        <TabsV2.Content value="personalization" class="settings-v2-panel">
          <SettingsPersonalizationV2 />
        </TabsV2.Content>
        <TabsV2.Content value="configuration" class="settings-v2-panel">
          <SettingsGeneralV2 sessionID={props.sessionID} section="configuration" />
        </TabsV2.Content>
        <TabsV2.Content value="notifications" class="settings-v2-panel">
          <SettingsGeneralV2 section="notifications" />
        </TabsV2.Content>
        <TabsV2.Content value="desktop" class="settings-v2-panel">
          <SettingsDesktopV2 />
        </TabsV2.Content>
        <TabsV2.Content value="data" class="settings-v2-panel">
          <SettingsDataV2 />
        </TabsV2.Content>

        <TabsV2.Content value="about" class="settings-v2-panel">
          <SettingsGeneralV2 section="about" />
        </TabsV2.Content>
        <TabsV2.Content value="shortcuts" class="settings-v2-panel">
          <SettingsKeybinds v2 />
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
