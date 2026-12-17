import { agentCopy } from "../pages/workbench/agent-copy"
import { chatCopy } from "../pages/workbench/chat-copy"
import { marketplaceCopy } from "../pages/workbench/marketplace/copy"
import { onboardingCopy } from "../pages/workbench/onboarding-copy"
import { readerCopy } from "../pages/workbench/reader-copy"
import { railCopy } from "../pages/workbench/rail-copy"
import { sidebarCopy } from "../pages/workbench/sidebar-copy"
import { settingsCopy } from "../components/settings-v2/settings-copy"
import { chatSettingsCopy } from "../components/settings-v2/chat-settings-copy"
import { agentSettingsCopy } from "../components/settings-v2/agent-settings-copy"
import { accountSettingsCopy } from "../components/settings-v2/account-settings-copy"
import { DESKTOP_NATIVE_ENGLISH } from "./desktop-native"
import type { dict } from "./en"

export const workbenchEnglish = {
  "settings.updates.action.download": DESKTOP_NATIVE_ENGLISH["settings.updates.action.download"],
  ...agentCopy,
  ...chatCopy,
  ...marketplaceCopy,
  ...onboardingCopy,
  ...readerCopy,
  ...railCopy,
  ...sidebarCopy,
  ...settingsCopy,
  ...chatSettingsCopy,
  ...agentSettingsCopy,
  ...accountSettingsCopy,
}
type WorkbenchKey = keyof typeof workbenchEnglish

// These controls use the same terms, in the same roles, as existing app controls.
const aliases: ReadonlyArray<readonly [WorkbenchKey, Exclude<keyof typeof dict, WorkbenchKey>]> = [
  ["workbench.appearance", "settings.general.section.appearance"],
  ["workbench.automations.learn", "common.learnMore"],
  ["workbench.brand", "desktop.menu.app"],
  ["workbench.chat.assistant", "context.breakdown.assistant"],
  ["workbench.chat.copy", "desktop.menu.copy"],
  ["workbench.chat.user", "context.breakdown.user"],
  ["workbench.customize.commands", "palette.group.commands"],
  ["workbench.customize.global", "context.breakdown.user"],
  ["workbench.customize.mcps", "dialog.mcp.title"],
  ["workbench.customize.plugins", "status.popover.tab.plugins"],
  ["workbench.customize.project", "command.category.project"],
  ["workbench.find.filesPlaceholder", "session.header.searchFiles"],
  ["workbench.rail.browser", "provider.connect.method.browser"],
  ["workbench.rail.changes", "session.review.change.other"],
  ["workbench.rail.files", "palette.group.files"],
  ["workbench.rail.openTerminal", "wsl.onboarding.openTerminal"],
  ["workbench.rail.terminal", "terminal.title"],
  ["workbench.sidebar.environment", "settings.providers.tag.environment"],
  ["workbench.sidebar.gettingStarted", "sidebar.gettingStarted.title"],
  ["workbench.sidebar.local", "session.new.workspace.triggerLocal"],
  ["workbench.sidebar.older", "home.sessions.group.older"],
  ["workbench.sidebar.reset", "common.reset"],
  ["workbench.sidebar.status", "status.popover.trigger"],
  ["workbench.sidebar.today", "home.sessions.group.today"],
  ["workbench.sidebar.workspace", "command.category.workspace"],
  ["workbench.sidebar.yesterday", "home.sessions.group.yesterday"],
]

export function withWorkbench<T extends Record<string, string>>(locale: T) {
  // New workbench phrases default to their English copy until the locale supplies a reviewed value.
  const labels: Record<WorkbenchKey, string> = { ...workbenchEnglish }
  for (const [key, source] of aliases) {
    const value = locale[source]
    if (value) labels[key] = value
  }
  return { ...labels, ...locale }
}
