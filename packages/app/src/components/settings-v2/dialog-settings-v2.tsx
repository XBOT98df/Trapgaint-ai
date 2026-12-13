import { Component, createSignal, Show, startTransition } from "solid-js"
import { createMediaQuery } from "@solid-primitives/media"
import { Dialog, DialogHeader, DialogTitle } from "@trapgaint-ai/ui/v2/dialog-v2"
import { TabsV2 } from "@trapgaint-ai/ui/v2/tabs-v2"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Icon } from "@trapgaint-ai/ui/icon"
import { useLanguage } from "@/context/language"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { isAgentWorkbench, usePlatform } from "@/context/platform"
import { SettingsAppearanceV2, SettingsGeneralV2, SettingsNotificationsV2 } from "./general"
import { SettingsAgentsV2 } from "./agents"
import { SettingsAccountV2 } from "./account"
import { SettingsAppsV2 } from "./apps"
import { SettingsDataControlsV2 } from "./data-controls"
import { SettingsPersonalizationV2 } from "./personalization"
import { SettingsSecurityV2 } from "./security"
import { WorkbenchSettingsNavigation } from "./workbench-navigation"
import { SettingsKeybinds } from "../settings-keybinds"
import { SettingsProvidersV2 } from "./providers"
import { SettingsModelsV2 } from "./models"
import "./settings-v2.css"
import "./workbench-settings.css"
import { SettingsServersV2 } from "./servers"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"

export const SettingsWindow: Component<{
  sessionID?: string
  directory?: string
  defaultValue?: string
  openPage: (page: string) => Promise<void>
}> = (props) => {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  const workbench = isAgentWorkbench(platform)
  const [tab, setTab] = createSignal(props.defaultValue ?? (workbench ? "general" : "providers"))
  const compact = createMediaQuery("(max-width: 767px)")
  const narrow = createMediaQuery("(max-width: 639px)")
  const phone = platform.os === "android"

  const back = () => (
    <div class="wb-settings-phone-heading">
      <button type="button" onClick={() => dialog.close()} aria-label={language.t("ui.common.back")}>
        <WorkbenchIcon name="back" />
      </button>
      <DialogTitle>{language.t("sidebar.settings")}</DialogTitle>
    </div>
  )

  return (
    <Dialog
      size="x-large"
      variant="settings"
      fullscreen={!workbench || phone}
      sheet={!workbench}
      class="settings-v2-dialog"
      containerClass={phone ? "wb-settings-dialog wb-settings-phone" : workbench ? "wb-settings-dialog" : undefined}
    >
      <Show when={!phone || props.defaultValue} fallback={<WorkbenchSettingsNavigation phone select={props.openPage} />}>
      <Show when={phone}>{back()}</Show>
      <TabsV2
        orientation={workbench && (narrow() || phone) ? "horizontal" : "vertical"}
        variant="settings"
        value={tab()}
        onChange={(value) => void startTransition(() => setTab(value))}
        class="settings-v2"
      >
        <Show
          when={workbench}
          fallback={
            <div class="settings-v2-nav-bar">
              <TabsV2.List>
                <div class="settings-v2-nav">
                  <div class="settings-v2-nav-section pt-8">
                    <Show when={!compact()}>
                      <div class="mb-3 px-1">
                        <ButtonV2 size="normal" variant="ghost-muted" icon="arrow-left" onClick={() => dialog.close()}>
                          {language.t("ui.common.back")}
                        </ButtonV2>
                      </div>
                    </Show>
                    <TabsV2.Trigger value="providers">
                      <Icon name="providers" />
                      {language.t("settings.providers.title")}
                    </TabsV2.Trigger>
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
          }
        >
          <Show when={!phone}>
            <WorkbenchSettingsNavigation select={(value) => void setTab(value)} />
          </Show>
        </Show>
        <TabsV2.Content value="general" class="settings-v2-panel">
          <SettingsGeneralV2 sessionID={props.sessionID} />
        </TabsV2.Content>
        <Show when={workbench}>
          <TabsV2.Content value="account" class="settings-v2-panel">
            <SettingsAccountV2 directory={props.directory} onProviders={() => setTab("providers")} />
          </TabsV2.Content>
          <TabsV2.Content value="appearance" class="settings-v2-panel">
            <SettingsAppearanceV2 />
          </TabsV2.Content>
          <TabsV2.Content value="notifications" class="settings-v2-panel">
            <SettingsNotificationsV2 />
          </TabsV2.Content>
          <TabsV2.Content value="personalization" class="settings-v2-panel">
            <SettingsPersonalizationV2 />
          </TabsV2.Content>
          <TabsV2.Content value="data" class="settings-v2-panel">
            <SettingsDataControlsV2 sessionID={props.sessionID} directory={props.directory} />
          </TabsV2.Content>
          <TabsV2.Content value="security" class="settings-v2-panel">
            <SettingsSecurityV2 sessionID={props.sessionID} directory={props.directory} />
          </TabsV2.Content>
          <TabsV2.Content value="agents" class="settings-v2-panel">
            <SettingsAgentsV2 />
          </TabsV2.Content>
          <TabsV2.Content value="apps" class="settings-v2-panel">
            <SettingsAppsV2 directory={props.directory} />
          </TabsV2.Content>
        </Show>
        <TabsV2.Content value="shortcuts" class="settings-v2-panel">
          <SettingsKeybinds v2 />
        </TabsV2.Content>
        <TabsV2.Content value="servers" class="settings-v2-panel">
          <SettingsServersV2 />
        </TabsV2.Content>
        <TabsV2.Content value="providers" class="settings-v2-panel">
          <SettingsProvidersV2 directory={() => props.directory} />
        </TabsV2.Content>
        <TabsV2.Content value="models" class="settings-v2-panel">
          <SettingsModelsV2 />
        </TabsV2.Content>
      </TabsV2>
      </Show>
    </Dialog>
  )
}
