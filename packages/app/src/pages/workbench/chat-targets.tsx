import { For, Show, createMemo } from "solid-js"
import { useParams } from "@solidjs/router"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { MenuV2 } from "@trapgaint-ai/ui/v2/menu-v2"
import { ProgressCircleV2 } from "@trapgaint-ai/ui/v2/progress-circle-v2"
import { getFilename } from "@trapgaint-ai/core/util/path"
import {
  PromptProjectAddButton,
  PromptProjectSelector,
  type PromptProjectController,
} from "@/components/prompt-project-selector"
import { createCompactionLabels } from "@/components/session/session-compaction-labels"
import { getCompactionUsage } from "@/components/session/session-compaction-metrics"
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
          <span class="wb-chat-laptop" aria-hidden="true" />
        </Show>
        <span>{machine()}</span>
        <span class="codicon codicon-chevron-down" aria-hidden="true" />
      </button>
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
