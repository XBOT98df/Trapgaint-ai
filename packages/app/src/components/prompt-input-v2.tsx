import { ImagePreview } from "@trapgaint-ai/ui/image-preview"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { ProviderIcon, inferProviderIcon } from "@trapgaint-ai/ui/provider-icon"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { Icon } from "@trapgaint-ai/ui/v2/icon"
import { KeybindV2 } from "@trapgaint-ai/ui/v2/keybind-v2"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"
import type { ReferenceInfo } from "@trapgaint-ai/sdk/v2/client"
import { makeEventListener } from "@solid-primitives/event-listener"
import { createEffect, createMemo, on, Show, createSignal, onMount, onCleanup, type JSX } from "solid-js"
import { createStore } from "solid-js/store"
import { Portal } from "solid-js/web"
import { ModelSelectorPopoverV2 } from "@/components/dialog-select-model"
import { DialogSelectModelUnpaidV2 } from "@/components/dialog-select-model-unpaid-v2"
import type { PromptInputProps } from "@/components/prompt-input/contracts"
import { normalizePromptHistoryEntry, promptLength, type PromptHistoryComment } from "@/components/prompt-input/history"
import { createPersistedPromptInputHistory } from "@/components/prompt-input/history-store"
import { promptDesignPlaceholder, promptPlaceholder } from "@/components/prompt-input/placeholder"
import { createPromptSubmit } from "@/components/prompt-input/submit"
import { selectionFromLines, type SelectedLineRange, useFile } from "@/context/file"
import { useComments } from "@/context/comments"
import { useCommand } from "@/context/command"
import { useLanguage } from "@/context/language"
import { useLayout } from "@/context/layout"
import { planModeTarget, showWorkbenchAgentPicker } from "@/context/local-agent"
import { usePermission } from "@/context/permission"
import { type ImageAttachmentPart, usePrompt } from "@/context/prompt"
import { isAgentWorkbench, isDesktopWorkbench, usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { WorkbenchChatTargets } from "@/pages/workbench/chat-targets"
import { createSessionTabs } from "@/pages/session/helpers"
import { showToast } from "@/utils/toast"
import { PromptInputV2, type PromptInputV2Suggestion } from "@trapgaint-ai/session-ui/v2/prompt-input"
import {
  createPromptInputV2Controller,
  createPromptInputV2State,
  type PromptInputV2Interaction,
} from "@trapgaint-ai/session-ui/v2/prompt-input/interaction"

export type PromptInputV2ComposerProps = {
  class?: string
  controller: PromptInputV2ComposerController
  borderUnderlay?: boolean
  phoneProject?: JSX.Element
  phoneReview?: JSX.Element
}

export type PromptInputV2ControllerProps = Omit<PromptInputProps, "class" | "submission">
export type PromptInputV2ComposerController = PromptInputV2Interaction & {
  readonly model: PromptInputProps["controls"]["model"]
  readonly phone?: ReturnType<typeof createPhonePrompt>
}

export function PromptInputV2Composer(props: PromptInputV2ComposerProps) {
  const dialog = useDialog()
  const command = useCommand()
  const language = useLanguage()
  const platform = usePlatform()
  const settings = useSettings()
  const workbench = isAgentWorkbench(platform)
  const mobile = platform.os === "android"
  const submitModifier = platform.os === "macos" ? "metaKey" : "ctrlKey"
  const phone = props.controller.phone
  let surface: HTMLDivElement | undefined

  if (phone) {
    createEffect(
      on(
        () => props.controller.attachments().length + props.controller.comments().length,
        (count, previous) => {
          if (count > (previous ?? 0)) phone.open()
        },
      ),
    )
    createEffect(() => {
      if (props.controller.state.mode === "shell") phone.open()
    })
    createEffect(() => {
      if (!phone.state.editing) return
      if (surface) {
        makeEventListener(
          surface,
          "keydown",
          (event) => {
            if (event.key !== "Escape" || props.controller.state.popover.type !== "closed") return
            event.preventDefault()
            event.stopPropagation()
            phone.close()
          },
          { capture: true },
        )
      }
      onCleanup(
        platform.onSystemBack?.(() => {
          if (props.controller.state.popover.type !== "closed") {
            props.controller.dispatch({ type: "popover.close" })
            return true
          }
          phone.close()
          return true
        }) ?? (() => {}),
      )
    })
  }

  return (
    <div
      ref={surface}
      class="flex flex-col gap-3"
      data-phone-composer={phone ? (phone.state.editing ? "expanded" : "compact") : undefined}
      onFocusIn={(event) => {
        if (phone && event.target instanceof HTMLElement && event.target.matches('[data-component="prompt-input"]'))
          phone.open()
      }}
    >
      <Show when={phone?.state.editing && phone}>
        {(editor) => (
          <>
            <PhoneComposerScrim
              surface={() => surface}
              dismiss={editor().close}
              label={language.t("workbench.chat.collapseComposer")}
            />
            <button
              class="wb-phone-composer-handle"
              type="button"
              aria-label={language.t("workbench.chat.collapseComposer")}
              onClick={editor().close}
            />
            {props.phoneProject}
          </>
        )}
      </Show>
      <Show when={phone && !phone.state.editing}>{props.phoneReview}</Show>
      <PromptInputV2
        controller={props.controller}
        workbench={workbench}
        touchWorkbench={mobile}
        touchExpanded={phone?.state.editing}
        dictation={
          phone?.state.available
            ? { label: language.t("workbench.chat.dictate"), busy: phone.state.listening, listen: phone.listen }
            : undefined
        }
        submitModifier={mobile || (workbench && settings.general.submitWithModEnter()) ? submitModifier : undefined}
        voiceLabel={workbench && !mobile ? language.t("workbench.chat.voiceUnavailable") : undefined}
        micLabel={workbench && !mobile ? language.t("workbench.chat.micUnavailable") : undefined}
        compactPlaceholder={
          workbench && !mobile && props.borderUnderlay ? language.t("workbench.chat.sendFollowUp") : undefined
        }
        borderUnderlay={props.borderUnderlay}
        class={props.class}
        variantControlVisible={!workbench && !props.controller.model.loading}
        attachKeybind={mobile ? [] : command.keybindParts("file.attach")}
        attachShortcut={mobile ? "" : command.keybind("file.attach")}
        modelControl={
          <PromptInputV2ModelControl
            workbench={workbench}
            loading={props.controller.model.loading}
            paid={props.controller.model.paid}
            title={language.t("command.model.choose")}
            keybind={mobile ? [] : command.keybindParts("model.choose")}
            model={props.controller.model.selection}
            providerID={inferProviderIcon(props.controller.model.selection.current()?.provider?.id ?? "", { providerName: props.controller.model.selection.current()?.provider?.name, modelIDs: [props.controller.model.selection.current()?.id].filter(Boolean) as string[], modelNames: [props.controller.model.selection.current()?.name].filter(Boolean) as string[] }) || undefined}
            modelName={props.controller.model.selection.current()?.name ?? language.t("dialog.model.select.title")}
            onClose={mobile ? undefined : props.controller.restoreFocus}
            onUnpaidClick={() =>
              dialog.show(() => <DialogSelectModelUnpaidV2 model={props.controller.model.selection} />)
            }
          />
        }
      />
      <Show when={workbench && !mobile && props.borderUnderlay}>
        <WorkbenchChatTargets input={props.controller} />
      </Show>
    </div>
  )
}

function PhoneComposerScrim(props: { surface: () => HTMLElement | undefined; dismiss: () => void; label: string }) {
  const platform = usePlatform()
  const [bounds, setBounds] = createSignal<DOMRect>()
  onMount(() => {
    const surface = props.surface()
    if (!surface) return
    // The keyboard resizes the WebView. Keep the hole in the backdrop aligned with the sheet.
    const measure = () => setBounds(surface.getBoundingClientRect())
    const observer = new ResizeObserver(measure)
    observer.observe(surface)
    observer.observe(document.documentElement)
    measure()
    platform.setSystemBarsDimmed?.(true)
    onCleanup(() => {
      observer.disconnect()
      platform.setSystemBarsDimmed?.(false)
    })
  })
  return (
    <Portal>
      <Show when={bounds()}>
        {(rect) => (
          <button
            type="button"
            class="wb-phone-composer-scrim"
            style={{
              height: rect().top + "px",
              "--sheet-left": rect().left + "px",
              "--sheet-width": rect().width + "px",
              "--sheet-height": rect().height + "px",
            }}
            aria-label={props.label}
            tabIndex={-1}
            onClick={props.dismiss}
          />
        )}
      </Show>
    </Portal>
  )
}

function createPhonePrompt(
  platform: ReturnType<typeof usePlatform>,
  target: () => unknown,
  editor: () => HTMLDivElement | undefined,
  controller: () => PromptInputV2Interaction,
) {
  const language = useLanguage()
  const [state, setState] = createStore({ editing: false, available: false, listening: false })
  const open = () => setState("editing", true)
  const close = () => {
    setState("editing", false)
    editor()?.blur()
  }
  onMount(() => {
    void platform.dictation
      ?.available()
      .then((available) => setState("available", available))
      .catch(() => {})
  })
  createEffect(on(target, close, { defer: true }))

  const listen = async () => {
    if (state.listening || !platform.dictation) return
    const destination = target()
    const field = editor()
    setState("listening", true)
    const transcript = await platform.dictation.listen().catch(() => {
      setState("available", false)
      if (field?.isConnected) showToast({ title: language.t("workbench.chat.micUnavailable") })
      return null
    })
    setState("listening", false)
    if (!transcript?.trim() || !field?.isConnected || destination !== target()) return
    controller().addPart({ type: "text", content: transcript, start: 0, end: transcript.length })
    open()
    controller().restoreFocus()
  }
  return { state, open, close, listen }
}

export function usePromptInputV2Controller(props: PromptInputV2ControllerProps): PromptInputV2ComposerController {
  const sdk = useSDK()
  const sync = useSync()
  const files = useFile()
  const layout = useLayout()
  const comments = useComments()
  const dialog = useDialog()
  const command = useCommand()
  const permission = usePermission()
  const language = useLanguage()
  const platform = usePlatform()
  const settings = useSettings()
  const workbench = isAgentWorkbench(platform)
  const desktop = isDesktopWorkbench(platform)
  const prompt = props.state ?? usePrompt()
  let editor: HTMLDivElement | undefined
  const phone: ReturnType<typeof createPhonePrompt> | undefined =
    platform.os === "android"
      ? createPhonePrompt(
          platform,
          () => prompt.capture(),
          () => editor,
          () => controller,
        )
      : undefined

  const interaction = createPromptInputV2State()
  const mode = () => interaction[0].mode
  const history = props.history ?? createPersistedPromptInputHistory()
  const tabs = () => props.controls.session.tabs
  const activeFileTab = createSessionTabs({
    tabs,
    pathFromTab: files.pathFromTab,
    normalizeTab: (tab) => (tab.startsWith("file://") ? files.tab(tab) : tab),
  }).activeFileTab
  const recent = createMemo(() => {
    const all = tabs().all()
    const active = activeFileTab()
    const order = active ? [active, ...all.filter((tab) => tab !== active)] : all
    return order.reduce<string[]>((result, tab) => {
      const path = files.pathFromTab(tab)
      if (!path || result.includes(path)) return result
      return [...result, path]
    }, [])
  })
  const info = createMemo(() => (props.controls.session.id ? sync().session.get(props.controls.session.id) : undefined))
  const working = createMemo(() => sync().data.session_working(props.controls.session.id ?? ""))
  const attachments = createMemo(() =>
    prompt.current().filter((part): part is ImageAttachmentPart => part.type === "image"),
  )
  const commentCount = createMemo(() => {
    if (mode() === "shell") return 0
    return prompt.context.items().filter((item) => !!item.comment?.trim()).length
  })
  const blank = createMemo(() => {
    const text = prompt
      .current()
      .map((part) => ("content" in part ? part.content : ""))
      .join("")
    return text.trim().length === 0 && attachments().length === 0 && commentCount() === 0
  })
  const stopping = createMemo(() => working() && blank())
  const placeholder = createMemo(() =>
    promptPlaceholder({
      mode: mode(),
      commentCount: commentCount(),
      example: mode() === "shell" ? "git status" : "",
      suggest: false,
      t: (key, params) => language.t(key as Parameters<typeof language.t>[0], params as never),
    }),
  )
  const NICE_SENTENCES = [
    "Ask anything, / for commands, @ for context",
    "What can I help you build today?",
    "Describe the feature you want to add",
    "Paste some code and let's refactor it!",
    "Ask a question about your codebase",
    "Let's write some tests for your project",
    "Need help debugging an issue?",
  ]
  const [sentenceIndex, setSentenceIndex] = createSignal(0)
  onMount(() => {
    if (workbench) return
    const interval = setInterval(() => {
      setSentenceIndex((i) => (i + 1) % NICE_SENTENCES.length)
    }, 5000)
    onCleanup(() => clearInterval(interval))
  })

  const designPlaceholder = () => {
    if (mode() !== "normal") {
      return promptDesignPlaceholder(mode(), placeholder(), (key, params) =>
        language.t(key as Parameters<typeof language.t>[0], params as never),
      )
    }
    if (phone)
      return language.t(props.controls.session.id ? "workbench.chat.phoneFollowUp" : "workbench.chat.phoneDraft")
    if (workbench)
      return language.t(props.controls.session.id ? "workbench.chat.followUp" : "workbench.chat.placeholder")
    return NICE_SENTENCES[sentenceIndex()]
  }

  const historyComments = () => {
    const byID = new Map(comments.all().map((item) => [`${item.file}\n${item.id}`, item] as const))
    return prompt.context.items().flatMap((item) => {
      const comment = item.comment?.trim()
      if (!comment) return []
      const selection = item.commentID ? byID.get(`${item.path}\n${item.commentID}`)?.selection : undefined
      const nextSelection =
        selection ??
        (item.selection
          ? ({ start: item.selection.startLine, end: item.selection.endLine } satisfies SelectedLineRange)
          : undefined)
      if (!nextSelection) return []
      return [
        {
          id: item.commentID ?? item.key,
          path: item.path,
          selection: { ...nextSelection },
          comment,
          time: item.commentID ? (byID.get(`${item.path}\n${item.commentID}`)?.time ?? Date.now()) : Date.now(),
          origin: item.commentOrigin,
          preview: item.preview,
        } satisfies PromptHistoryComment,
      ]
    })
  }
  const restoreHistoryComments = (items: PromptHistoryComment[]) => {
    comments.replace(
      items.map((item) => ({
        id: item.id,
        file: item.path,
        selection: { ...item.selection },
        comment: item.comment,
        time: item.time,
      })),
    )
    prompt.context.replaceComments(
      items.map((item) => ({
        type: "file",
        path: item.path,
        selection: selectionFromLines(item.selection),
        comment: item.comment,
        commentID: item.id,
        commentOrigin: item.origin,
        preview: item.preview,
      })),
    )
  }

  const accepting = createMemo(() => {
    const id = props.controls.session.id
    if (!id) return permission.isAutoAcceptingDirectory(sdk().directory)
    return permission.isAutoAccepting(id, sdk().directory)
  })
  const submission = createPromptSubmit({
    prompt,
    info,
    imageAttachments: attachments,
    commentCount,
    autoAccept: accepting,
    mode,
    working,
    editor: () => editor,
    queueScroll: () => requestAnimationFrame(() => editor?.scrollIntoView({ block: "nearest" })),
    promptLength,
    addToHistory: (value, mode) => controller.addHistory(value, mode),
    resetHistoryNavigation: () => controller.resetHistory(),
    setMode: (next) => controller.dispatch({ type: next === "shell" ? "mode.shell" : "mode.normal" }),
    setPopover: (popover) => {
      if (!popover) controller.dispatch({ type: "popover.close" })
    },
    newSessionWorktree: () => props.newSessionWorktree,
    onNewSessionWorktreeReset: props.onNewSessionWorktreeReset,
    shouldQueue: props.shouldQueue,
    onQueue:
      phone && props.onQueue
        ? (draft) => {
            props.onQueue?.(draft)
            phone.close()
          }
        : props.onQueue,
    onAbort: props.onAbort,
    onSubmit: phone
      ? () => {
          props.onSubmit?.()
          phone.close()
        }
      : props.onSubmit,
    model: props.controls.model.selection,
  })

  const referenceDescription = (reference: ReferenceInfo) =>
    reference.source.type === "git" ? reference.source.repository : reference.source.path
  const references = createMemo(() =>
    sync()
      .data.reference.filter((reference) => !reference.hidden)
      .map((reference) => ({
        id: `reference:${reference.name}`,
        kind: "reference" as const,
        label: `@${reference.name}`,
        path: reference.path,
        description: reference.description ?? referenceDescription(reference),
        mention: {
          type: "file" as const,
          path: reference.path,
          content: `@${reference.name}`,
          start: 0,
          end: 0,
          mime: "application/x-directory",
          filename: reference.name,
        },
      })),
  )
  const resources = createMemo(() =>
    Object.values(sync().data.mcp_resource).map((resource) => ({
      id: `resource:${resource.server}:${resource.uri}`,
      kind: "resource" as const,
      label: `@${resource.name}`,
      path: resource.uri,
      description: resource.description,
      mention: {
        type: "file" as const,
        path: resource.uri,
        content: `@${resource.name}`,
        start: 0,
        end: 0,
        mime: resource.mimeType ?? "text/plain",
        filename: resource.name,
        url: resource.uri,
        source: {
          type: "resource" as const,
          text: { value: `@${resource.name}`, start: 0, end: resource.name.length + 1 },
          clientName: resource.server,
          uri: resource.uri,
        },
      },
      resource,
    })),
  )
  const context = createMemo<PromptInputV2Suggestion[]>(() => [
    ...references(),
    ...props.controls.agents.available
      .filter((agent) => !agent.hidden && agent.mode !== "primary")
      .map((agent) => ({
        id: `agent:${agent.name}`,
        kind: "agent" as const,
        label: `@${agent.name}`,
        mention: { type: "agent" as const, name: agent.name, content: `@${agent.name}`, start: 0, end: 0 },
      })),
    ...resources(),
    ...recent().map((path) => ({
      id: `file:${path}`,
      kind: "file" as const,
      label: path,
      path,
      recent: true,
      mention: { type: "file" as const, path, content: `@${path}`, start: 0, end: 0 },
    })),
  ])
  const slashCommands = createMemo(() => [
    ...sync().data.command.map((item) => ({
      id: `custom.${item.name}`,
      trigger: item.name,
      title: item.name,
      description: item.description,
      type: "custom" as const,
    })),
    ...command.options
      .filter((item) => !item.disabled && !item.id.startsWith("suggested.") && item.slash)
      .map((item) => ({
        id: item.id,
        trigger: item.slash!,
        title: item.title,
        description: item.description,
        type: "builtin" as const,
      })),
  ])
  const commands = createMemo<PromptInputV2Suggestion[]>(() =>
    slashCommands().map((item) => ({
      id: item.id,
      kind: "command",
      label: `/${item.trigger}`,
      trigger: item.trigger,
      title: item.title,
      description: item.description,
      keybind: command.keybindParts(item.id),
    })),
  )
  const variants = createMemo(() => ["default", ...props.controls.model.selection.variant.list()])
  const previous = new WeakMap<ReturnType<typeof prompt.capture>, string>()
  const selectAgent = (value: string) => {
    const agents = props.controls.agents
    if (value === agents.current || !agents.options.includes(value)) return
    if (desktop && value === "plan") previous.set(prompt.capture(), agents.current)
    if (workbench && !agents.visible && value !== "build" && value !== "plan") {
      settings.general.setShowCustomAgents(true)
    }
    agents.select(value)
  }
  const controller = createPromptInputV2Controller({
    store: () => prompt.capture().store,
    state: interaction,
    identity: () => prompt.capture(),
    history: {
      entries: (mode) =>
        history.entries(mode).map((value) => {
          const entry = normalizePromptHistoryEntry(value)
          return { prompt: entry.prompt, metadata: entry.comments }
        }),
      add: (value, mode) => history.add(value, mode, mode === "shell" ? [] : historyComments()),
      capture: historyComments,
      restore: (metadata) => restoreHistoryComments(metadata as PromptHistoryComment[]),
    },
    commands,
    context,
    searchContextFiles: async (query) =>
      (await files.searchFilesAndDirectories(query)).map((path) => ({
        id: `file:${path}`,
        kind: "file",
        label: path,
        path,
        mention: { type: "file", path, content: `@${path}`, start: 0, end: 0 },
      })),
    onContextRemove(item) {
      if (item?.commentID) comments.remove(item.path, item.commentID)
    },
    openAttachment: (attachment) =>
      dialog.show(() => <ImagePreview src={attachment.blob.url} alt={attachment.filename} />),
    openContext(key) {
      const item = controller.contextItem(key)
      if (item) openComment(item, props, sync, layout, files, comments)
    },
    onEditor(element) {
      editor = element as HTMLDivElement
      props.ref?.(editor)
    },
    onSuggestionSelect(item) {
      if (item.kind !== "command") return
      const selected = slashCommands().find((entry) => entry.id === item.id)
      if (!selected || selected.type === "custom") return
      return () => command.trigger(selected.id, "slash")
    },
    attachments: {
      picker: platform.openAttachmentPickerDialog,
      directory: () => sdk().directory,
      isDialogActive: () => !!dialog.active,
      warn: () =>
        showToast({
          title: language.t("prompt.toast.pasteUnsupported.title"),
          description: language.t("prompt.toast.pasteUnsupported.description"),
        }),
      duplicate: () => showToast({ title: language.t("prompt.toast.attachmentDuplicate.title") }),
      onError: (error) =>
        showToast({
          variant: "error",
          title: language.t("common.requestFailed"),
          description: error instanceof Error ? error.message : String(error),
        }),
      readClipboardImage: platform.readClipboardImage,
      getPathForFile: platform.getPathForFile,
      store: platform.draftStore?.putBlob,
    },
    view: {
      placeholder: designPlaceholder,
      onKeyDown(event) {
        if (!desktop || mode() !== "normal" || interaction[0].popover.type !== "closed") return
        if (event.defaultPrevented || event.isComposing || event.key !== "Tab" || !event.shiftKey) return
        if (event.ctrlKey || event.metaKey || event.altKey) return
        const agents = props.controls.agents
        const target = planModeTarget(agents.options, agents.current, previous.get(prompt.capture()))
        if (!target) return
        event.preventDefault()
        if (!event.repeat) selectAgent(target)
      },
      get agent() {
        const visible = workbench
          ? showWorkbenchAgentPicker(settings.general.showAgentPicker(), props.controls.agents.current)
          : props.controls.agents.visible
        return visible && props.controls.agents.options.length > 0
          ? {
              options: () =>
                props.controls.agents.options.map((name) => ({
                  id: name,
                  label:
                    name === "build"
                      ? language.t("command.category.agent")
                      : name === "plan"
                        ? workbench
                          ? language.t("workbench.chat.plan")
                          : "Architect"
                        : name,
                })),
              current: () => props.controls.agents.current,
              onSelect: selectAgent,
              keybind: () => command.keybindParts("agent.cycle"),
            }
          : undefined
      },
      variant: {
        options: () => variants().map((value) => ({ id: value, label: value })),
        current: () => props.controls.model.selection.variant.current() ?? "default",
        onSelect: (value) => props.controls.model.selection.variant.set(value === "default" ? undefined : value),
        keybind: () => command.keybindParts("model.variant.cycle"),
      },
      submit: {
        stopping,
        working,
        onSubmit: () => void submission.handleSubmit(new Event("submit")),
        onStop: () => void submission.abort(),
      },
    },
  })
  Object.defineProperties(controller, {
    model: { get: () => props.controls.model },
    phone: { value: phone },
  })

  command.register("prompt-input", () => [
    ...(desktop
      ? [
          {
            id: "prompt.mode.plan",
            title: language.t("workbench.chat.enterPlan"),
            category: language.t("command.category.agent"),
            slash: sync().data.command.some((item) => item.name === "plan") ? undefined : "plan",
            disabled: mode() !== "normal" || !props.controls.agents.options.includes("plan"),
            onSelect: () => {
              selectAgent("plan")
              controller.restoreFocus()
            },
          },
        ]
      : []),
    {
      id: "file.attach",
      title: language.t("prompt.action.attachFile"),
      category: language.t("command.category.file"),
      keybind: "mod+u",
      disabled: controller.state.mode !== "normal",
      onSelect: () => controller.attach(),
    },
    {
      id: "prompt.mode.shell",
      title: language.t("command.prompt.mode.shell"),
      category: language.t("command.category.session"),
      keybind: "mod+shift+x",
      disabled: controller.state.mode === "shell",
      onSelect: () => controller.dispatch({ type: "mode.shell" }),
    },
    {
      id: "prompt.mode.normal",
      title: language.t("command.prompt.mode.normal"),
      category: language.t("command.category.session"),
      keybind: "mod+shift+e",
      disabled: controller.state.mode === "normal",
      onSelect: () => controller.dispatch({ type: "mode.normal" }),
    },
  ])

  createEffect(
    on(
      () => props.edit?.id,
      (id) => {
        const edit = props.edit
        if (!id || !edit) return
        prompt.context.items().forEach((item) => prompt.context.remove(item.key))
        edit.context.forEach((item) =>
          prompt.context.add({
            type: item.type,
            path: item.path,
            selection: item.selection,
            comment: item.comment,
            commentID: item.commentID,
            commentOrigin: item.commentOrigin,
            preview: item.preview,
          }),
        )
        controller.dispatch({ type: "mode.normal" })
        controller.resetHistory()
        prompt.set(edit.prompt, promptLength(edit.prompt))
        controller.restoreFocus()
        props.onEditLoaded?.()
      },
      { defer: true },
    ),
  )

  return controller as PromptInputV2ComposerController
}

function PromptInputV2ModelControl(props: {
  workbench?: boolean
  loading: boolean
  paid: boolean
  title: string
  keybind: string[]
  model: PromptInputV2ComposerController["model"]["selection"]
  providerID?: string
  modelName: string
  onClose?: () => void
  onUnpaidClick: () => void
}) {
  const shouldAnimate = createMemo<boolean>((previous) => previous ?? props.loading)
  const content = () => (
    <>
      <Show when={props.workbench ? undefined : props.providerID}>
        {(providerID) => (
          <ProviderIcon
            id={providerID()}
            class="size-4 shrink-0 opacity-40 group-hover:opacity-100 transition-opacity duration-150"
            style={{ "will-change": "opacity", transform: "translateZ(0)" }}
          />
        )}
      </Show>
      <span class="truncate leading-4">{props.modelName}</span>
      <Show when={props.workbench && props.model.variant.current()}>
        {(effort) => <span class="model-selector-effort">{effort()}</span>}
      </Show>
      <span class="-ml-0.5 -mr-1 flex shrink-0">
        <Icon name="chevron-down" />
      </span>
    </>
  )
  return (
    <Show when={!props.loading}>
      <TooltipV2
        class={props.workbench ? "wb-chat-control-model" : undefined}
        placement="top"
        gutter={4}
        value={
          <>
            {props.title}
            <KeybindV2 keys={props.keybind} variant="neutral" />
          </>
        }
      >
        <Show
          when={props.workbench || props.paid || props.model.list().length > 0}
          fallback={
            <ButtonV2
              data-action="prompt-model"
              data-control-type="dialog"
              variant="ghost-muted"
              size="normal"
              class="min-w-0 max-w-[220px] justify-start ![font-weight:440] group"
              classList={{ "animate-in fade-in": shouldAnimate() }}
              style={{ height: "28px" }}
              onClick={props.onUnpaidClick}
            >
              {content()}
            </ButtonV2>
          }
        >
          <ModelSelectorPopoverV2
            workbench={props.workbench}
            model={props.model}
            trigger={(triggerProps) => (
              <ButtonV2
                {...triggerProps}
                variant="ghost-muted"
                size="normal"
                style={{ height: "28px" }}
                class="min-w-0 max-w-[220px] justify-start ![font-weight:440] group"
                classList={{ "animate-in fade-in": shouldAnimate() }}
                data-action="prompt-model"
                data-control-type="popover"
              >
                {content()}
              </ButtonV2>
            )}
            onClose={props.onClose}
          />
        </Show>
      </TooltipV2>
    </Show>
  )
}

function openComment(
  item: { path: string; commentID?: string; commentOrigin?: "review" | "file" },
  props: PromptInputV2ControllerProps,
  sync: ReturnType<typeof useSync>,
  layout: ReturnType<typeof useLayout>,
  files: ReturnType<typeof useFile>,
  comments: ReturnType<typeof useComments>,
) {
  if (!item.commentID) return
  const focus = { file: item.path, id: item.commentID }
  comments.setActive(focus)
  const queueFocus = (attempts = 6) => {
    requestAnimationFrame(() => {
      comments.setFocus({ ...focus })
      if (attempts <= 0) return
      requestAnimationFrame(() => {
        const current = comments.focus()
        if (current?.file === focus.file && current.id === focus.id) queueFocus(attempts - 1)
      })
    })
  }
  const diffs = props.controls.session.id ? sync().data.session_diff[props.controls.session.id] : undefined
  const review =
    item.commentOrigin === "review" || (item.commentOrigin !== "file" && diffs?.some((diff) => diff.file === item.path))
  if (!props.controls.session.reviewPanel.opened()) props.controls.session.reviewPanel.open()
  if (review) {
    layout.fileTree.setTab("changes")
    props.controls.session.tabs.setActive("review")
    queueFocus()
    return
  }
  layout.fileTree.setTab("all")
  const tab = files.tab(item.path)
  void props.controls.session.tabs.open(tab)
  props.controls.session.tabs.setActive(tab)
  void Promise.resolve(files.load(item.path)).finally(() => queueFocus())
}
