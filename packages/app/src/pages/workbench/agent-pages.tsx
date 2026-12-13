import { DropdownMenu } from "@trapgaint-ai/ui/dropdown-menu"
import { createQuery } from "@tanstack/solid-query"
import { createMemo, For, Show } from "solid-js"
import { createStore } from "solid-js/store"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { SYSTEM_WORKSPACE } from "@/utils/workspace"
import "./agent-pages.css"

const sections = ["plugins", "mcps", "skills", "subagents", "rules", "commands", "hooks"] as const
type Section = (typeof sections)[number]
const docs: Record<Section, string> = {
  plugins: "plugins",
  mcps: "mcp-servers",
  skills: "skills",
  subagents: "agents",
  rules: "rules",
  commands: "commands",
  hooks: "plugins",
}

export type AgentPage = "automations" | "customize"

export function AgentPages(props: { page: AgentPage; directory?: string; openSettings: () => void }) {
  return (
    <Show when={props.page === "customize"} fallback={<Automations />}>
      <Customize directory={props.directory} openSettings={props.openSettings} />
    </Show>
  )
}

function Automations() {
  const language = useLanguage()
  const platform = usePlatform()
  const [state, setState] = createStore({ details: false })
  return (
    <section class="wb-page" aria-label={language.t("workbench.automations")}>
      <div class="wb-automations">
        <h1>{language.t("workbench.automations")}</h1>
        <p>{language.t("workbench.automations.intro")}</p>
        <div class="wb-automation-card">
          <div class="wb-automation-art" aria-hidden="true">
            <div>
              {["robot", "history", "git-pull-request"].map((icon) => (
                <span>
                  <i class={"codicon codicon-" + icon} />
                  <b />
                </span>
              ))}
            </div>
          </div>
          <div class="wb-automation-copy">
            <h2>{language.t("workbench.automations.heading")}</h2>
            <ul>
              <li>{language.t("workbench.automations.agents")}</li>
              <li>{language.t("workbench.automations.triggers")}</li>
            </ul>
            <button
              type="button"
              class="wb-upgrade"
              aria-expanded={state.details}
              onClick={() => setState("details", !state.details)}
            >
              {language.t("workbench.automations.upgrade")}
            </button>
            <button
              type="button"
              onClick={() => platform.openExternal("https://cursor.com/docs/cloud-agent/automations")}
            >
              {language.t("workbench.automations.learn")}
            </button>
            <Show when={state.details}>
              <p role="status">{language.t("workbench.automations.details")}</p>
            </Show>
          </div>
        </div>
      </div>
    </section>
  )
}

function Customize(props: { directory?: string; openSettings: () => void }) {
  const language = useLanguage()
  const platform = usePlatform()
  const server = useServerSync()
  const sdk = useServerSDK()
  const [state, setState] = createStore({ section: "plugins" as Section, query: "", scope: "all" as "all" | "global" })
  const skills = createQuery(() => {
    const client = sdk()
    const directory = state.scope === "all" && props.directory ? props.directory : SYSTEM_WORKSPACE
    return {
      queryKey: [client.scope, directory, "customize-skills"],
      enabled: state.section === "skills",
      retry: false,
      queryFn: async () => {
        if ((await client.protocol) === "v1") {
          const result = await client.client.app.skills({ directory }, { throwOnError: true })
          return result.data.map((skill) => skill.name)
        }
        const result = await client.api.skill.list({ location: { directory } })
        return result.data.map((skill) => skill.name)
      },
    }
  })
  const items = createMemo(() => {
    const project =
      props.directory && state.scope !== "global" ? server().peek(props.directory, { bootstrap: false })[0] : undefined
    const config = project?.config ?? server().data.config
    switch (state.section) {
      case "plugins":
        return (config.plugin ?? []).map((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin))
      case "mcps":
        return Object.keys(config.mcp ?? {})
      case "skills":
        return skills.data ?? []
      case "subagents":
        return Object.keys(config.agent ?? {})
      case "rules":
        return config.instructions ?? []
      case "commands":
        return Object.keys(config.command ?? {})
      case "hooks":
        return []
    }
  })
  const matches = createMemo(() =>
    items().filter((item) => item.toLocaleLowerCase().includes(state.query.trim().toLocaleLowerCase())),
  )
  const openDocs = () => platform.openExternal("https://trapgaint.studio/docs/" + docs[state.section] + "/")
  return (
    <section class="wb-page" aria-label={language.t("workbench.sidebar.customize")}>
      <div class="wb-customize">
        <h1 class="sr-only">{language.t("workbench.sidebar.customize")}</h1>
        <div class="wb-customize-search">
          <label>
            <WorkbenchIcon name="search" />
            <input
              type="search"
              value={state.query}
              aria-label={language.t("workbench.customize.search")}
              placeholder={language.t("workbench.customize.search")}
              onInput={(event) => setState("query", event.currentTarget.value)}
            />
          </label>
          <button
            type="button"
            class="wb-bright"
            onClick={() => platform.openExternal("https://cursor.com/marketplace")}
          >
            {language.t("workbench.customize.marketplace")}
          </button>
        </div>
        <div class="wb-customize-tabs" role="toolbar" aria-label={language.t("workbench.sidebar.customize")}>
          <DropdownMenu placement="bottom-start">
            <DropdownMenu.Trigger class="wb-scope" aria-label={language.t("workbench.customize.scope")}>
              <WorkbenchIcon name="browser" />
              {language.t(state.scope === "all" ? "workbench.customize.all" : "workbench.customize.global")}
              <i class="codicon codicon-chevron-down" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content class="wb-menu">
                <DropdownMenu.Item onSelect={() => setState("scope", "all")}>
                  {language.t("workbench.customize.all")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => setState("scope", "global")}>
                  {language.t("workbench.customize.global")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu>
          <span class="wb-scope-divider" />
          <For each={sections}>
            {(section) => (
              <button
                type="button"
                aria-pressed={state.section === section}
                onClick={() => setState("section", section)}
              >
                {language.t(`workbench.customize.${section}`)}
              </button>
            )}
          </For>
        </div>
        <div class="wb-customize-content">
          <Show
            when={state.section !== "skills" || (!skills.isPending && !skills.isError)}
            fallback={
              <Show when={skills.isError} fallback={<p role="status">{language.t("common.loading")}</p>}>
                <p role="status">{language.t("workbench.customize.skills.error")}</p>
                <div class="wb-customize-actions">
                  <button type="button" onClick={() => void skills.refetch()}>
                    {language.t("workbench.sidebar.retry")}
                  </button>
                </div>
              </Show>
            }
          >
            <Show
              when={matches().length}
              fallback={
                <>
                  <h2>
                    {state.query
                      ? language.t("workbench.customize.noResults")
                      : state.section === "plugins"
                        ? language.t("workbench.customize.plugins.title")
                        : language.t(`workbench.customize.${state.section}`)}
                  </h2>
                  <Show when={!state.query}>
                    <p>{language.t(`workbench.customize.${state.section}.detail`)}</p>
                    <div class="wb-customize-actions">
                      <DropdownMenu placement="bottom-start">
                        <DropdownMenu.Trigger class="wb-bright">
                          <i class="codicon codicon-add" />
                          {language.t("workbench.customize.add")}
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Portal>
                          <DropdownMenu.Content class="wb-menu">
                            <DropdownMenu.Item onSelect={openDocs}>
                              {language.t("workbench.customize.docs")}
                            </DropdownMenu.Item>
                            <DropdownMenu.Item onSelect={props.openSettings}>
                              {language.t("sidebar.settings")}
                            </DropdownMenu.Item>
                          </DropdownMenu.Content>
                        </DropdownMenu.Portal>
                      </DropdownMenu>
                      <button type="button" onClick={openDocs}>
                        {language.t("workbench.customize.docs")}
                      </button>
                    </div>
                  </Show>
                </>
              }
            >
              <ul class="wb-customize-items">
                <For each={matches()}>{(name) => <li>{name}</li>}</For>
              </ul>
            </Show>
          </Show>
        </div>
      </div>
    </section>
  )
}
