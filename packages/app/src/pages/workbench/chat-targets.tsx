import { For, Show, createMemo, createSignal } from "solid-js"
import { useParams } from "@solidjs/router"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { MenuV2 } from "@trapgaint-ai/ui/v2/menu-v2"
import { ProgressCircleV2 } from "@trapgaint-ai/ui/v2/progress-circle-v2"
import { getFilename } from "@trapgaint-ai/core/util/path"
import type { PromptInputV2ComposerController } from "@/components/prompt-input-v2"
import {
  PromptProjectAddButton,
  PromptProjectSelector,
  type PromptProjectController,
} from "@/components/prompt-project-selector"
import { createCompactionLabels } from "@/components/session/session-compaction-labels"
import { WorkbenchIcon } from "@/components/workbench-icon"
import { getCompactionUsage } from "@/components/session/session-compaction-metrics"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { usePlatform } from "@/context/platform"
import { useSDK } from "@/context/sdk"
import { ServerConnection, serverName } from "@/context/server"
import { useServerSDK } from "@/context/server-sdk"
import { useServerSync } from "@/context/server-sync"
import { useSync } from "@/context/sync"
import { useProviders } from "@/hooks/use-providers"
import type { NewSessionWorkspaceController } from "@/pages/new-session/new-session-workspace-controller"

export function WorkbenchChatProject(props: { controller: PromptProjectController }) {
  const language = useLanguage()
  return (
    <Show when={!props.controller.empty()} fallback={<PromptProjectAddButton controller={props.controller} />}>
      <PromptProjectSelector
        controller={props.controller}
        placement="bottom-start"
        triggerLabel={(name) => language.t("workbench.chat.projectPicker", { name })}
      />
    </Show>
  )
}

export function WorkbenchChatTargets(props: {
  input: PromptInputV2ComposerController
  project?: PromptProjectController
  workspace?: NewSessionWorkspaceController
}) {
  const language = useLanguage()
  const platform = usePlatform()
  const sdk = useSDK()
  const server = useServerSDK()
  const sync = useSync()
  const serverSync = useServerSync()
  const providers = useProviders(() => sdk().directory)
  const dialog = useDialog()
  const params = useParams<{ id?: string }>()
  const labels = createCompactionLabels(language)
  const worktree = () => props.workspace?.selection.value()
  const branch = () => {
    const selected = worktree()
    if (selected === "create") return
    if (selected && selected !== "main") return serverSync().child(selected)[0].vcs?.branch
    return props.workspace?.bar.branch() ?? sync().data.vcs?.branch
  }
  const worktreeLabel = () => {
    const selected = worktree()
    if (selected === "create") return language.t("workspace.new")
    if (selected && selected !== "main") return branch() ?? getFilename(selected)
    return branch() ?? (props.workspace?.bar.visible() ? language.t("session.new.workspace.triggerLocal") : undefined)
  }
  const machine = () => {
    const connection = server().server
    if (!ServerConnection.local(connection)) return serverName(connection)
    if (platform.os === "macos") return language.t("workbench.chat.thisMac")
    if (platform.os === "windows") return language.t("workbench.chat.thisPC")
    return language.t("workbench.chat.thisComputer")
  }
  const usage = createMemo(() =>
    params.id
      ? getCompactionUsage({
          messages: sync().data.message[params.id],
          providers: providers.all(),
          compaction: serverSync().data.config.compaction,
        })
      : undefined,
  )
  const servers = async () => {
    const { DialogSelectServer } = await import("@/components/dialog-select-server")
    dialog.show(() => <DialogSelectServer />)
  }

  return (
    <div class="wb-chat-targets">
      <Show when={props.project}>{(project) => <WorkbenchChatProject controller={project()} />}</Show>
      <Show when={worktreeLabel()}>
        {(name) => (
          <MenuV2 placement={props.project ? "bottom-start" : "top-start"} gutter={4} fitViewport>
            <MenuV2.Trigger
              class="wb-chat-location"
              aria-label={language.t("workbench.chat.branchPicker", { name: name() })}
            >
              <Show when={!props.project}>
                <span class="codicon codicon-git-branch" aria-hidden="true" />
              </Show>
              <span>{name()}</span>
              <span class="codicon codicon-chevron-down" aria-hidden="true" />
            </MenuV2.Trigger>
            <MenuV2.Portal>
              <MenuV2.Content class="wb-chat-control-menu">
                <MenuV2.Group>
                  <MenuV2.GroupLabel>{sdk().directory}</MenuV2.GroupLabel>
                  <Show when={props.workspace?.bar.visible() && props.workspace}>
                    {(workspace) => (
                      <MenuV2.RadioGroup
                        value={worktree() === workspace().project.root() ? "main" : worktree()}
                        onChange={workspace().selection.set}
                      >
                        <MenuV2.RadioItem value="main">{language.t("session.new.workspace.local")}</MenuV2.RadioItem>
                        <For each={workspace().project.workspaces()}>
                          {(path) => <MenuV2.RadioItem value={path}>{getFilename(path)}</MenuV2.RadioItem>}
                        </For>
                        <MenuV2.RadioItem value="create">{language.t("workspace.new")}</MenuV2.RadioItem>
                      </MenuV2.RadioGroup>
                    )}
                  </Show>
                  <Show when={branch()}>
                    {(value) => (
                      <MenuV2.Item onSelect={() => void navigator.clipboard.writeText(value())}>
                        {language.t("workbench.chat.copyBranch")}
                      </MenuV2.Item>
                    )}
                  </Show>
                </MenuV2.Group>
              </MenuV2.Content>
            </MenuV2.Portal>
          </MenuV2>
        )}
      </Show>
      <button
        class="wb-chat-location"
        type="button"
        aria-label={language.t("workbench.chat.hostPicker", { name: machine() })}
        onClick={() => void servers()}
      >
        <Show
          when={ServerConnection.local(server().server)}
          fallback={<span class="codicon codicon-cloud" aria-hidden="true" />}
        >
          <WorkbenchIcon name="computer" size={15} />
        </Show>
        <span>{machine()}</span>
        <span class="codicon codicon-chevron-down" aria-hidden="true" />
      </button>
      <Show when={props.input.state.mode === "normal" && props.input.view.agent}>
        {(agent) => <WorkbenchChatMode input={props.input} agent={agent()} />}
      </Show>
      <Show when={usage()}>
        {(value) => (
          <span class="wb-chat-usage" title={labels(value()).used + " · " + labels(value()).budget}>
            <ProgressCircleV2 percentage={value().percent} />
          </span>
        )}
      </Show>
    </div>
  )
}

function WorkbenchChatMode(props: {
  input: PromptInputV2ComposerController
  agent: NonNullable<PromptInputV2ComposerController["view"]["agent"]>
}) {
  const language = useLanguage()
  const command = useCommand()
  const [open, setOpen] = createSignal(false)
  const current = () => props.agent.current()
  const label = () => props.agent.options().find((option) => option.id === current())?.label ?? current()
  const icon = (id: string) => (id === "plan" ? "codicon-compass" : id === "build" ? "codicon-agent" : "codicon-robot")
  const hint = (id: string) => {
    if (id === "plan") return language.t("workbench.chat.planHint")
    if (id === "build") return language.t("workbench.chat.agentHint")
  }

  command.register("workbench-mode", () => [
    {
      id: "prompt.mode.choose",
      title: language.t("workbench.chat.chooseMode"),
      category: language.t("command.category.agent"),
      keybind: "mod+shift+m",
      when: (event) => !event.repeat && !event.isComposing && props.input.state.popover.type === "closed",
      onSelect: () => setOpen((value) => !value),
    },
  ])

  return (
    <MenuV2 open={open()} onOpenChange={setOpen} placement="top-end" gutter={6} modal={false} fitViewport>
      <MenuV2.Trigger
        class="wb-chat-mode"
        data-action="prompt-agent"
        data-mode={current()}
        aria-label={language.t("workbench.chat.currentMode", { name: label() })}
        title={hint(current()) ? command.keybind("prompt.mode.choose") : label()}
      >
        <span class={`wb-chat-mode-icon codicon ${icon(current())}`} aria-hidden="true" />
        <span>{label()}</span>
        <span class="codicon codicon-chevron-down" aria-hidden="true" />
      </MenuV2.Trigger>
      <MenuV2.Portal>
        <MenuV2.Content class="wb-chat-control-menu wb-chat-mode-menu">
          <MenuV2.RadioGroup
            value={current()}
            onChange={(value) => {
              props.agent.onSelect(value)
              props.input.restoreFocus()
            }}
          >
            <For each={props.agent.options()}>
              {(option) => (
                <MenuV2.RadioItem
                  value={option.id}
                  data-mode={option.id}
                  textValue={option.label}
                  title={hint(option.id) ?? option.label}
                  aria-description={hint(option.id)}
                  closeOnSelect
                >
                  <span class={`wb-chat-mode-icon codicon ${icon(option.id)}`} aria-hidden="true" />
                  <span>{option.label}</span>
                </MenuV2.RadioItem>
              )}
            </For>
          </MenuV2.RadioGroup>
        </MenuV2.Content>
      </MenuV2.Portal>
    </MenuV2>
  )
}
