import { createMemo, createSignal, For, Show } from "solid-js"
import { Dynamic } from "solid-js/web"
import { DialogTitle } from "@trapgaint-ai/ui/v2/dialog-v2"
import { TabsV2 } from "@trapgaint-ai/ui/v2/tabs-v2"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { ExternalLink } from "@/components/external-link"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"

const groups = [
  {
    title: "workbench.settings.preferences",
    pages: [
      {
        id: "account",
        title: "settings.account.title",
        terms: ["settings.account.organizations", "settings.account.providers"],
      },
      {
        id: "general",
        title: "settings.tab.general",
        terms: [
          "settings.general.row.language.title",
          "settings.general.row.shell.title",
          "settings.general.row.pinchZoom.title",
          "settings.general.section.updates",
          "settings.updates.changelog",
        ],
      },
      {
        id: "appearance",
        title: "settings.general.section.appearance",
        terms: [
          "settings.general.row.colorScheme.title",
          "settings.general.row.theme.title",
          "settings.general.row.uiFont.title",
          "settings.general.row.font.title",
          "settings.general.row.terminalFont.title",
        ],
      },
      {
        id: "notifications",
        title: "workbench.settings.notifications",
        terms: ["settings.general.section.notifications", "settings.general.section.sounds"],
      },
      {
        id: "personalization",
        title: "workbench.settings.personalization",
        terms: [
          "settings.personalization.instructions",
          "settings.personalization.style",
          "settings.personalization.nickname",
          "settings.personalization.occupation",
        ],
      },
      {
        id: "data",
        title: "workbench.settings.dataControls",
        terms: [
          "settings.dataControls.exportChat",
          "settings.dataControls.exportAll",
          "settings.dataControls.exportSettings",
          "settings.dataControls.sharing",
        ],
      },
      {
        id: "security",
        title: "workbench.settings.security",
        terms: ["command.category.permissions", "command.permissions.autoaccept.enable", "settings.security.chat", "settings.security.workspace"],
      },
    ],
  },
  {
    title: "command.category.workspace",
    pages: [
      {
        id: "agents",
        title: "settings.agents.title",
        terms: [
          "settings.general.row.followup.title",
          "workbench.settings.agents.model.title",
          "settings.general.row.reasoningSummaries.title",
          "workbench.settings.agents.picker.title",
          "workbench.settings.agents.submit.description",
          "settings.general.row.shellToolPartsExpanded.title",
          "settings.general.row.editToolPartsExpanded.title",
        ],
      },
      { id: "models", title: "settings.models.title", terms: [] },
      {
        id: "providers",
        title: "settings.providers.title",
        terms: ["settings.providers.section.connected", "provider.connect.method.apiKey"],
      },
      {
        id: "apps",
        title: "workbench.settings.apps",
        terms: ["workbench.customize.mcps", "status.popover.tab.plugins"],
      },
      { id: "servers", title: "status.popover.tab.servers", terms: [] },
      { id: "shortcuts", title: "settings.shortcuts.title", terms: [] },
    ],
  },
] as const

export function WorkbenchSettingsNavigation(props: { phone?: boolean; select: (tab: string) => void | Promise<void> }) {
  const language = useLanguage()
  const platform = usePlatform()
  const dialog = useDialog()
  const [query, setQuery] = createSignal("")
  const search = createMemo(() => query().trim().toLocaleLowerCase())
  const matches = createMemo(() =>
    groups.flatMap((group) =>
      group.pages.flatMap((page) => {
        const title = language.t(page.title)
        const terms =
          platform.os === "android" && page.id === "general"
            ? page.terms.filter(
                (key) => key !== "settings.general.row.shell.title" && key !== "settings.general.row.pinchZoom.title",
              )
            : page.terms
        const labels = [title, ...terms.map((key) => language.t(key))]
        return labels
          .filter((label) => label.toLocaleLowerCase().includes(search()))
          .map((label) => ({ id: page.id, title, label }))
      }),
    ),
  )
  let rail: HTMLElement | undefined
  const navigate = async (match: ReturnType<typeof matches>[number]) => {
    await props.select(match.id)
    setQuery("")
    requestAnimationFrame(() => {
      const panel = props.phone
        ? document.querySelector<HTMLElement>('.wb-settings-phone [role="tabpanel"]:not([hidden])')
        : rail?.parentElement?.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')
      if (!panel) return
      panel.focus({ preventScroll: true })
      const row = Array.from(
        panel.querySelectorAll('[data-slot="settings-v2-row-title"], [data-action="settings-changelog"], h3, label'),
      ).find((item) => item.textContent?.trim() === match.label)
      if (row instanceof HTMLButtonElement && row.getAttribute("aria-expanded") === "false") row.click()
      row?.scrollIntoView({ block: "nearest" })
    })
  }

  return (
    <aside ref={rail} class="wb-settings-rail">
      <div class="wb-settings-rail-heading">
        <button
          type="button"
          onClick={() => dialog.close()}
          aria-label={language.t("ui.common.back")}
          title={language.t("ui.common.back")}
        >
          <WorkbenchIcon name="back" />
        </button>
        <DialogTitle>{language.t("sidebar.settings")}</DialogTitle>
      </div>
      <label class="wb-settings-search">
        <WorkbenchIcon name="search" />
        <input
          type="search"
          value={query()}
          placeholder={language.t("workbench.settings.search")}
          aria-label={language.t("workbench.settings.search")}
          onInput={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && search() && matches()[0]) {
              event.preventDefault()
              navigate(matches()[0])
            }
          }}
        />
      </label>
      <div class="wb-settings-navigation" hidden={!!search()}>
        <Dynamic component={props.phone ? "nav" : TabsV2.List} aria-label={language.t("sidebar.settings")}>
          <For each={groups}>
            {(group) => (
              <div class="wb-settings-group">
                <div class="wb-settings-group-title">{language.t(group.title)}</div>
                <For each={group.pages}>
                  {(page) => (
                    <Dynamic
                      component={props.phone ? "button" : TabsV2.Trigger}
                      value={page.id}
                      type="button"
                      onClick={props.phone ? () => void props.select(page.id) : undefined}
                    >
                      <WorkbenchIcon name={page.id === "general" ? "settings" : page.id} />
                      {language.t(page.title)}
                      <Show when={props.phone}><WorkbenchIcon name="chevron" /></Show>
                    </Dynamic>
                  )}
                </For>
              </div>
            )}
          </For>
        </Dynamic>
      </div>
      <Show when={search()}>
        <div class="wb-settings-results" aria-label={language.t("workbench.settings.search")}>
          <For each={matches()} fallback={<p role="status">{language.t("palette.empty")}</p>}>
            {(match) => (
              <button type="button" onClick={() => navigate(match)}>
                <WorkbenchIcon name={match.id === "general" ? "settings" : match.id} />
                <span>
                  {match.label}
                  <Show when={match.label !== match.title}>
                    <small>{match.title}</small>
                  </Show>
                </span>
              </button>
            )}
          </For>
        </div>
      </Show>
      <div class="wb-settings-version">
        <span>
          {language.t(platform.os === "android" ? "workbench.brand" : "app.name.desktop")}{" "}
          <Show when={platform.version}>v{platform.version}</Show>
        </span>
        <Show when={!props.phone}>
          <ExternalLink href="https://icons8.com/">{language.t("workbench.settings.iconCredit")}</ExternalLink>
        </Show>
      </div>
    </aside>
  )
}
