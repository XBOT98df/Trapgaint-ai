import {
  Component,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  createUniqueId,
  For,
  Match,
  on,
  onMount,
  Show,
  Switch,
  onCleanup,
  Index,
  type Accessor,
  type JSX,
  type ComponentProps,
} from "solid-js"
import { createStore } from "solid-js/store"
import stripAnsi from "strip-ansi"
import { Dynamic } from "solid-js/web"
import {
  AgentPart,
  AssistantMessage,
  FilePart,
  Message as MessageType,
  Part as PartType,
  ReasoningPart,
  Session,
  TextPart,
  ToolPart,
  UserMessage,
  Todo,
  QuestionAnswer,
  QuestionInfo,
} from "@trapgaint-ai/sdk/v2"
import { useData } from "../context"
import { useFileComponent } from "@trapgaint-ai/ui/context/file"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { type UiI18n, useI18n } from "@trapgaint-ai/ui/context/i18n"
import { BasicTool, GenericTool, ToolOutput } from "./basic-tool"
import { toolText } from "./tool-payload"
import {
  agentListSubtitle,
  contextSubtitle,
  currentTimeSubtitle,
  executeSubtitle,
  formatElapsed,
  lspSubtitle,
  mcpAuthSubtitle,
  mcpResourceSubtitle,
  mcpResourcesSubtitle,
  memorySubtitle,
  newContextWindowSubtitle,
  planEnterSubtitle,
  readRange,
  readSubtitle,
  scheduleSubtitle,
  searchSubtitle,
  sendMessageSubtitle,
  sleepSubtitle,
  taskBoardSubtitle,
  taskControlSubtitle,
  unifiedExecSubtitle,
  worktreeSubtitle,
} from "./tool-subtitle"
import { Accordion } from "@trapgaint-ai/ui/accordion"
import { StickyAccordionHeader } from "@trapgaint-ai/ui/sticky-accordion-header"
import { Collapsible } from "@trapgaint-ai/ui/collapsible"
import { FileIcon } from "@trapgaint-ai/ui/file-icon"
import { Icon } from "@trapgaint-ai/ui/icon"
import { ToolErrorCard } from "./tool-error-card"
import { Checkbox } from "@trapgaint-ai/ui/checkbox"
import { DiffChanges } from "@trapgaint-ai/ui/diff-changes"
import { Markdown } from "./markdown"
import { disposeStreamingCode, highlightStreamingCode } from "./markdown-worker"
import { ImagePreview } from "@trapgaint-ai/ui/image-preview"
import { getDirectory as _getDirectory, getFilename } from "@trapgaint-ai/core/util/path"
import { AttachmentCardV2 } from "../v2/components/attachment-card-v2"
import { CommentCardV2 } from "../v2/components/comment-card-v2"
import { checksum } from "@trapgaint-ai/core/util/encode"
import { redact } from "@trapgaint-ai/core/util/secret"
import { Tooltip } from "@trapgaint-ai/ui/tooltip"
import { IconButton } from "@trapgaint-ai/ui/icon-button"
import { Icon as IconV2 } from "@trapgaint-ai/ui/v2/icon"
import { IconButtonV2 } from "@trapgaint-ai/ui/v2/icon-button-v2"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"
import { Spinner } from "@trapgaint-ai/ui/spinner"
import { TextShimmer } from "@trapgaint-ai/ui/text-shimmer"
import { patchFiles } from "./apply-patch-file"
import { partDefaultOpen } from "./part-default-open"
import { createGroupOpenLatch } from "./context-tool-group-open"
import { groupableTool, HIDDEN_TOOLS, toolFailed, toolGroupBreaks } from "./tool-group-limit"
import { readShellTokens, writeShellTokens } from "./shell-token-cache"
import { readTerminalScroll, terminalAtBottom, terminalFollowTop, writeTerminalScroll } from "./terminal-scroll"
import { toolGroupSummary } from "./tool-group-summary"
import { animate, type AnimationPlaybackControls } from "motion"
import { attached, inline, kind, typeLabel } from "./message-file"
import { readPartText } from "./message-part-text"
import { SessionProgressIndicatorV2 } from "../v2/components/session-progress-indicator-v2"

async function writeClipboard(text: string): Promise<boolean> {
  const body = typeof document === "undefined" ? undefined : document.body
  if (body) {
    const textarea = document.createElement("textarea")
    textarea.value = text
    textarea.setAttribute("readonly", "")
    textarea.style.position = "fixed"
    textarea.style.opacity = "0"
    textarea.style.pointerEvents = "none"
    body.appendChild(textarea)
    textarea.select()
    const copied = document.execCommand("copy")
    body.removeChild(textarea)
    if (copied) return true
  }

  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard
  if (!clipboard?.writeText) return false
  return clipboard.writeText(text).then(
    () => true,
    () => false,
  )
}

/* The command line slides in once, when the call starts. Anything that rebuilds the card
   afterwards — collapsing and reopening it, or the promotion of a lone tool row into a
   context group mid-run — has to leave it alone, or the row blinks every time. */
const animatedShellCommands = new Set<string>()

function ShellSubmessage(props: { text: string; animate?: boolean; animateKey?: string }) {
  let widthRef: HTMLSpanElement | undefined
  let valueRef: HTMLSpanElement | undefined
  const key = props.animateKey
  const first = props.animate === true && (key === undefined || !animatedShellCommands.has(key))
  if (first && key !== undefined) animatedShellCommands.add(key)

  onMount(() => {
    if (!first) return
    requestAnimationFrame(() => {
      if (widthRef) {
        animate(widthRef, { width: "auto" }, { type: "spring", visualDuration: 0.25, bounce: 0 })
      }
      if (valueRef) {
        animate(valueRef, { opacity: 1, filter: "blur(0px)" }, { duration: 0.32, ease: [0.16, 1, 0.3, 1] })
      }
    })
  })

  return (
    <span data-component="shell-submessage" dir="ltr">
      <span ref={widthRef} data-slot="shell-submessage-width" style={{ width: first ? "0px" : undefined }}>
        <span data-slot="basic-tool-tool-subtitle">
          <span
            ref={valueRef}
            data-slot="shell-submessage-value"
            style={first ? { opacity: 0, filter: "blur(2px)" } : undefined}
          >
            {props.text}
          </span>
        </span>
      </span>
    </span>
  )
}

/* The command line runs through the same shiki pass a fenced ```bash block gets —
   the markdown worker already holds the highlighter and the TrapGaint theme, so the
   terminal card borrows it rather than shipping a second one. It renders as plain
   text until the tokens come back, and stays plain text for good if the worker is
   unavailable (SSR, tests): the command has to be readable either way. */
function ShellCode(props: { code: string; language?: string }) {
  const isBash = () => !props.language || props.language === "bash"
  const bashTokens = createMemo(() => {
    if (!isBash()) return null
    const raw = props.code
    const parts = raw.split(/([ \t\n]+|"[^"]*"|'[^']*'|>>|>|<|2>&1|;|&&|\|\||\|)/g).filter(Boolean)
    return parts.map((part) => {
      if (/^[ \t\n]+$/.test(part)) {
        return { text: part, color: "" }
      }
      if (part.startsWith('"') || part.startsWith("'")) {
        return { text: part, color: "#4fc950" }
      }
      if (part.startsWith("$") || part.includes("$")) {
        return { text: part, color: "#ffa657" }
      }
      if (/^(>|>>|<|2>&1|;|&&|\|\||\|)$/.test(part)) {
        return { text: part, color: "#ff7b72" }
      }
      if (part.startsWith("-")) {
        return { text: part, color: "#38bdf8" }
      }
      if (/^(\.\/|[a-zA-Z0-9_\-\.\/]+)$/.test(part)) {
        return { text: part, color: "#38bdf8" }
      }
      return { text: part, color: "" }
    })
  })

  const key = createUniqueId()
  const language = () => props.language ?? "bash"
  const [tokens] = createResource(
    () => (isBash() ? null : { code: props.code, language: language() }),
    async (arg) => {
      if (!arg || !arg.code.trim()) return []
      try {
        const state = await highlightStreamingCode(key, arg.code, arg.language, true)
        writeShellTokens(arg.code, arg.language, state.stable)
        return state.stable
      } catch {
        return []
      }
    },
    { initialValue: [] },
  )
  const highlighted = () => {
    if (isBash()) return null
    const live = tokens.latest
    if (live && live.length) return live
    return readShellTokens(props.code, language())
  }

  onCleanup(() => {
    if (!isBash()) disposeStreamingCode(key)
  })

  return (
    <code data-slot="bash-code">
      <Show
        when={bashTokens()}
        fallback={
          <Show when={highlighted()?.length} fallback={props.code}>
            <For each={highlighted()}>{(token) => <span style={token[1]}>{token[0]}</span>}</For>
          </Show>
        }
      >
        {(tokens) => (
          <For each={tokens()}>
            {(token) => (
              <span style={{ color: token.color || "inherit" }}>
                {token.text}
              </span>
            )}
          </For>
        )}
      </Show>
    </code>
  )
}

/* The output window of a terminal card: 240px of a command that may still be printing.
   It follows the newest line while the command runs and stops the moment the reader
   scrolls up to read something, and it remembers where it was left so the card being
   rebuilt underneath it does not read as the output jumping back to the top. */
function TerminalOutput(props: { partID?: string; running: boolean; text: string }) {
  const i18n = useI18n()
  let view: HTMLDivElement | undefined
  let follow = false

  const store = () => {
    if (!view?.isConnected) return
    writeTerminalScroll(props.partID, { top: view.scrollTop, follow })
  }

  onMount(() => {
    if (!view) return
    const state = readTerminalScroll(props.partID, props.running)
    follow = state.follow
    view.scrollTop = Number.isFinite(state.top) ? state.top : view.scrollHeight
    store()
  })

  createEffect(
    on(
      () => props.text,
      () => {
        if (!view) return
        const top = terminalFollowTop(view, follow)
        if (top !== undefined) view.scrollTop = top
        store()
      },
    ),
  )

  return (
    <div
      ref={view}
      data-slot="bash-scroll"
      data-scrollable
      tabIndex={0}
      role="region"
      aria-label={i18n.t("ui.scrollView.ariaLabel")}
      onScroll={() => {
        if (!view) return
        follow = terminalAtBottom(view)
        store()
      }}
    >
      <pre data-slot="bash-pre">
        <code>{props.text}</code>
      </pre>
    </div>
  )
}

interface Diagnostic {
  range: {
    start: { line: number; character: number }
    end: { line: number; character: number }
  }
  message: string
  severity?: number
}

function getDiagnostics(
  diagnosticsByFile: Record<string, Diagnostic[]> | undefined,
  filePath: string | undefined,
): Diagnostic[] {
  if (!diagnosticsByFile || !filePath) return []
  const diagnostics = diagnosticsByFile[filePath] ?? []
  return diagnostics.filter((d) => d.severity === 1).slice(0, 3)
}

function DiagnosticsDisplay(props: { diagnostics: Diagnostic[] }): JSX.Element {
  const i18n = useI18n()
  return (
    <Show when={props.diagnostics.length > 0}>
      <div data-component="diagnostics">
        <For each={props.diagnostics}>
          {(diagnostic) => (
            <div data-slot="diagnostic">
              <span data-slot="diagnostic-label">{i18n.t("ui.messagePart.diagnostic.error")}</span>
              <span data-slot="diagnostic-location">
                [{diagnostic.range.start.line + 1}:{diagnostic.range.start.character + 1}]
              </span>
              <span data-slot="diagnostic-message">{diagnostic.message}</span>
            </div>
          )}
        </For>
      </div>
    </Show>
  )
}

export interface MessageProps {
  message: MessageType
  parts: PartType[]
  actions?: UserActions
  markdownUserText?: boolean
  showAssistantCopyPartID?: string | null
  showReasoningSummaries?: boolean
  useV2Actions?: boolean
  comments?: UserMessageComment[]
}

export type SessionAction = (input: { sessionID: string; messageID: string }) => Promise<void> | void

export type UserActions = {
  fork?: SessionAction
  revert?: SessionAction
  openAttachment?: (file: FilePart) => void
}

export type UserMessageComment = {
  path: string
  comment: string
  selection?: {
    startLine: number
    endLine: number
  }
}

export interface MessagePartProps {
  part: PartType
  message: MessageType
  hideDetails?: boolean
  defaultOpen?: boolean
  toolOpen?: boolean
  onToolOpenChange?: (open: boolean) => void
  deferToolContent?: boolean
  virtualizeDiff?: boolean
  onContentRendered?: () => void
  showAssistantCopyPartID?: string | null
  turnDurationMs?: number
  useV2Actions?: boolean
}

function MessageActionButton(
  props: Pick<ComponentProps<"button">, "disabled" | "onMouseDown" | "onClick" | "aria-label"> & {
    icon: "check" | "copy" | "reset"
    label: JSX.Element
    useV2?: boolean
  },
) {
  const icon = () => (props.icon === "copy" ? "outline-copy" : props.icon)
  return (
    <Show
      when={props.useV2}
      fallback={
        <Tooltip value={props.label} placement="top" gutter={4}>
          <IconButton
            icon={props.icon}
            size="normal"
            variant="ghost"
            disabled={props.disabled}
            onMouseDown={props.onMouseDown}
            onClick={props.onClick}
            aria-label={props["aria-label"]}
          />
        </Tooltip>
      }
    >
      <TooltipV2 value={props.label} placement="top" gutter={4}>
        <IconButtonV2
          icon={<IconV2 name={icon()} size="small" />}
          size="normal"
          variant="ghost-muted"
          disabled={props.disabled}
          onMouseDown={props.onMouseDown}
          onClick={props.onClick}
          aria-label={props["aria-label"]}
        />
      </TooltipV2>
    </Show>
  )
}

export type PartComponent = Component<MessagePartProps>

export const PART_MAPPING: Record<string, PartComponent | undefined> = {}

const TEXT_RENDER_PACE_MS = 24
const TEXT_RENDER_IMMEDIATE = 512
const TEXT_RENDER_SNAP = /[\s.,!?;:)\]]/

function step(size: number) {
  if (size <= 12) return 2
  if (size <= 48) return 4
  if (size <= 96) return 8
  return Math.min(256, Math.ceil(size / 4))
}

function next(text: string, start: number) {
  const end = Math.min(text.length, start + step(text.length - start))
  const max = Math.min(text.length, end + 8)
  for (let i = end; i < max; i++) {
    if (TEXT_RENDER_SNAP.test(text[i] ?? "")) return i + 1
  }
  return end
}

function createPacedValue(getValue: () => string, live?: () => boolean) {
  const [value, setValue] = createSignal(getValue())
  let shown = getValue()
  let timeout: ReturnType<typeof setTimeout> | undefined

  const clear = () => {
    if (!timeout) return
    clearTimeout(timeout)
    timeout = undefined
  }

  const sync = (text: string) => {
    shown = text
    setValue(text)
  }

  const run = () => {
    timeout = undefined
    const text = getValue()
    if (!live?.()) {
      sync(text)
      return
    }
    if (!text.startsWith(shown) || text.length <= shown.length) {
      sync(text)
      return
    }
    if (text.length - shown.length <= TEXT_RENDER_IMMEDIATE) {
      sync(text)
      return
    }
    const end = next(text, shown.length)
    sync(text.slice(0, end))
    if (end < text.length) timeout = setTimeout(run, TEXT_RENDER_PACE_MS)
  }

  createEffect(() => {
    const text = getValue()
    if (!live?.()) {
      clear()
      sync(text)
      return
    }
    if (!text.startsWith(shown) || text.length < shown.length) {
      clear()
      sync(text)
      return
    }
    if (text.length - shown.length <= TEXT_RENDER_IMMEDIATE) {
      clear()
      sync(text)
      return
    }
    if (text.length === shown.length || timeout) return
    timeout = setTimeout(run, TEXT_RENDER_PACE_MS)
  })

  onCleanup(() => {
    clear()
  })

  return value
}

function PacedMarkdown(props: { text: string; cacheKey: string; streaming: boolean }) {
  const value = createPacedValue(
    () => props.text,
    () => props.streaming,
  )

  return (
    <Show when={value()}>
      <Markdown text={value()} cacheKey={props.cacheKey} streaming={props.streaming} />
    </Show>
  )
}

function relativizeProjectPath(path: string, directory?: string) {
  if (!path) return ""
  if (!directory) return path
  if (directory === "/") return path
  if (directory === "\\") return path
  if (path === directory) return ""

  const separator = directory.includes("\\") ? "\\" : "/"
  const prefix = directory.endsWith(separator) ? directory : directory + separator
  if (!path.startsWith(prefix)) return path
  return path.slice(directory.length)
}

function getDirectory(path: string | undefined) {
  const data = useData()
  return relativizeProjectPath(_getDirectory(path), data.directory)
}

import type { IconProps } from "@trapgaint-ai/ui/icon"
import { normalize, resolveFileDiff } from "./session-diff"

export type ToolInfo = {
  icon: IconProps["name"]
  title: string
  subtitle?: string
}

function agentTitle(i18n: UiI18n, type?: string) {
  if (!type) return i18n.t("ui.tool.agent.default")
  return i18n.t("ui.tool.agent", { type })
}

const agentTones: Record<string, string> = {
  ask: "var(--icon-agent-ask-base)",
  build: "var(--icon-agent-build-base)",
  docs: "var(--icon-agent-docs-base)",
  plan: "var(--icon-agent-plan-base)",
}

const v2AgentTones: Record<string, string> = {
  build: "var(--v2-agent-build-solid)",
  explore: "var(--v2-agent-explore-solid)",
  plan: "var(--v2-agent-plan-solid)",
  review: "var(--v2-agent-review-solid)",
  writer: "var(--v2-agent-writer-solid)",
}

const agentThemeColors: Record<string, string> = {
  primary: "var(--text-interactive-base)",
  secondary: "var(--text-base)",
  accent: "var(--icon-info-base)",
  success: "var(--icon-success-base)",
  warning: "var(--icon-warning-base)",
  error: "var(--icon-critical-base)",
  info: "var(--icon-info-base)",
}

const v2AgentThemeColors: Record<string, string> = {
  primary: "var(--v2-text-text-accent)",
  secondary: "var(--v2-text-text-muted)",
  accent: "var(--v2-icon-icon-accent)",
  success: "var(--v2-state-fg-success)",
  warning: "var(--v2-state-fg-warning)",
  error: "var(--v2-state-fg-danger)",
  info: "var(--v2-state-fg-info)",
}

const agentPalette = [
  "var(--icon-agent-ask-base)",
  "var(--icon-agent-build-base)",
  "var(--icon-agent-docs-base)",
  "var(--icon-agent-plan-base)",
  "var(--syntax-info)",
  "var(--syntax-success)",
  "var(--syntax-warning)",
  "var(--syntax-property)",
  "var(--syntax-constant)",
  "var(--text-diff-add-base)",
  "var(--text-diff-delete-base)",
  "var(--icon-warning-base)",
]

function tone(name: string) {
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return agentPalette[hash % agentPalette.length]
}

function taskAgent(
  raw: unknown,
  list?: readonly { name: string; color?: string }[],
): { name?: string; color?: string; v2Color?: string } {
  if (typeof raw !== "string" || !raw) return {}
  const key = raw.toLowerCase()
  const item = list?.find((entry) => entry.name === raw || entry.name.toLowerCase() === key)
  const v2Tone = item?.color ? undefined : v2AgentTones[key]
  const color = agentColor(item?.color, agentThemeColors) ?? agentTones[key] ?? tone(key)
  const v2Color = agentColor(item?.color, v2AgentThemeColors) ?? v2Tone ?? color
  return {
    name: item?.name ?? `${raw[0]!.toUpperCase()}${raw.slice(1)}`,
    color,
    v2Color,
  }
}

function agentColor(value: string | undefined, themeColors: Record<string, string>) {
  if (!value) return
  return themeColors[value] ?? value
}

function newLayout() {
  return typeof document !== "undefined" && document.body.hasAttribute("data-new-layout")
}

function webSearchProviderLabel(provider: unknown, i18n: ReturnType<typeof useI18n>) {
  const name = provider === "parallel" ? "Parallel" : provider === "exa" ? "Exa" : undefined
  if (name) return i18n.t("ui.tool.websearch.provider", { provider: name })
  return i18n.t("ui.tool.websearch")
}

export function getToolInfo(
  tool: string,
  input: any = {},
  metadata: Record<string, unknown> | undefined = {},
): ToolInfo {
  const i18n = useI18n()
  switch (tool) {
    case "read":
      return {
        icon: "glasses",
        title: i18n.t("ui.tool.read"),
        subtitle: input.filePath ? getFilename(input.filePath) : undefined,
      }
    case "list":
      return {
        icon: "bullet-list",
        title: i18n.t("ui.tool.list"),
        subtitle: input.path ? getFilename(input.path) : undefined,
      }
    case "glob":
      return {
        icon: "magnifying-glass-menu",
        title: i18n.t("ui.tool.search"),
        subtitle: searchSubtitle(input.pattern, input.path, i18n),
      }
    case "grep":
      return {
        icon: "magnifying-glass-menu",
        title: i18n.t("ui.tool.search"),
        subtitle: searchSubtitle(input.pattern, input.path, i18n),
      }
    case "webfetch":
      return {
        icon: "window-cursor",
        title: i18n.t("ui.tool.webfetch"),
        subtitle: input.url,
      }
    case "websearch":
      return {
        icon: "window-cursor",
        title: webSearchProviderLabel(metadata?.provider, i18n),
        subtitle: input.query,
      }
    case "task": {
      // A fork is this session continued in a child, so it is named for what it is
      // rather than read as an agent type that happens to be called "fork".
      if (metadata?.["fork"] === true) {
        return { icon: "task", title: i18n.t("ui.tool.agent.fork"), subtitle: input.description }
      }
      const type =
        typeof input.subagent_type === "string" && input.subagent_type
          ? input.subagent_type[0]!.toUpperCase() + input.subagent_type.slice(1)
          : undefined
      return {
        icon: "task",
        title: agentTitle(i18n, type),
        subtitle: input.description,
      }
    }
    case "bash":
    case "shell":
      return {
        icon: "console",
        title: i18n.t("ui.tool.shell"),
        subtitle: input.command,
      }
    case "edit":
      return {
        icon: "code-lines",
        title: i18n.t("ui.messagePart.title.edit"),
        subtitle: input.filePath ? getFilename(input.filePath) : undefined,
      }
    case "write":
      return {
        icon: "code-lines",
        title: i18n.t("ui.messagePart.title.write"),
        subtitle: input.filePath || input.path ? getFilename(input.filePath || input.path) : undefined,
      }
    case "patch":
    case "apply_patch":
      return {
        icon: "code-lines",
        title: i18n.t("ui.tool.patch"),
        subtitle: input.files?.length
          ? `${input.files.length} ${i18n.t(input.files.length > 1 ? "ui.common.file.other" : "ui.common.file.one")}`
          : undefined,
      }
    case "todowrite":
      return {
        icon: "checklist",
        title: i18n.t("ui.tool.todos"),
      }
    case "question":
      return {
        icon: "bubble-5",
        title: i18n.t("ui.tool.questions"),
      }
    case "skill":
      return {
        icon: "brain",
        title: input.name || i18n.t("ui.tool.skill"),
      }
    case "context":
    case "context_remaining":
      return {
        icon: "gauge",
        title: i18n.t("ui.tool.context"),
        subtitle: contextSubtitle(metadata, i18n),
      }
    case "sleep":
      return {
        icon: "clock",
        title: i18n.t("ui.tool.sleep"),
        subtitle: sleepSubtitle(input, metadata, i18n),
      }
    case "current_time":
      return {
        icon: "clock",
        title: i18n.t("ui.tool.currentTime"),
        subtitle: currentTimeSubtitle(metadata),
      }
    case "tool_search":
    case "toolsearch":
      return {
        icon: "mcp",
        title: i18n.t("ui.tool.toolSearch"),
        subtitle: typeof input.query === "string" ? input.query : undefined,
      }
    case "notebook":
    case "notebook_edit":
      return {
        icon: "code-lines",
        title: i18n.t("ui.tool.notebook"),
        subtitle: input.filePath ? getFilename(input.filePath) : undefined,
      }
    case "unified_exec":
      return {
        icon: "terminal",
        title: i18n.t("ui.tool.unifiedExec"),
        subtitle: unifiedExecSubtitle(input, metadata),
      }
    case "lsp":
      return {
        icon: "magnifying-glass-menu",
        title: i18n.t("ui.tool.lsp"),
        subtitle: lspSubtitle(input),
      }
    case "execute":
      return {
        icon: "code",
        title: i18n.t("ui.tool.execute"),
        subtitle: executeSubtitle(metadata, i18n),
      }
    case "invalid":
      return {
        icon: "warning",
        title: i18n.t("ui.tool.invalid"),
        subtitle: typeof input.tool === "string" && input.tool ? input.tool : undefined,
      }
    case "plan_exit":
      return {
        icon: "circle-check",
        title: i18n.t("ui.tool.plan"),
        subtitle: i18n.t("ui.tool.plan.subtitle"),
      }
    case "plan_enter":
      return {
        icon: "enter",
        title: i18n.t("ui.tool.planEnter"),
        subtitle: planEnterSubtitle(metadata, i18n),
      }
    case "list_mcp_resources":
      return {
        icon: "mcp",
        title: i18n.t("ui.tool.mcpResources"),
        subtitle: mcpResourcesSubtitle(metadata, i18n),
      }
    case "read_mcp_resource":
      return {
        icon: "mcp",
        title: i18n.t("ui.tool.mcpResource"),
        subtitle: mcpResourceSubtitle(input, metadata),
      }
    case "mcp_auth":
      return {
        icon: "shield",
        title: i18n.t("ui.tool.mcpAuth"),
        subtitle: mcpAuthSubtitle(input, metadata),
      }
    case "agent_list":
      return {
        icon: "subagent",
        title: i18n.t("ui.tool.agentList"),
        subtitle: agentListSubtitle(metadata, i18n),
      }
    case "task_output":
      return {
        icon: "subagent",
        title: i18n.t("ui.tool.taskOutput"),
        subtitle: taskControlSubtitle(input, metadata),
      }
    case "task_stop":
      return {
        icon: "stop",
        title: i18n.t("ui.tool.taskStop"),
        subtitle: taskControlSubtitle(input, metadata),
      }
    case "enter_worktree":
      return {
        icon: "branch",
        title: i18n.t("ui.tool.enterWorktree"),
        subtitle: worktreeSubtitle(input, metadata, i18n),
      }
    case "exit_worktree":
      return {
        icon: "branch",
        title: i18n.t("ui.tool.exitWorktree"),
        subtitle: worktreeSubtitle(input, metadata, i18n),
      }
    case "task_create":
    case "task_get":
    case "task_list":
    case "task_update":
      return {
        icon: "checklist",
        title: i18n.t("ui.tool.taskBoard"),
        subtitle: taskBoardSubtitle(input, metadata, i18n),
      }
    case "memory":
      return {
        icon: "archive",
        title: i18n.t("ui.tool.memory"),
        subtitle: memorySubtitle(input, metadata, i18n),
      }
    case "send_message":
      return {
        icon: "speech-bubble",
        title: i18n.t("ui.tool.sendMessage"),
        subtitle: sendMessageSubtitle(input, metadata, i18n),
      }
    case "new_context_window":
      return {
        icon: "reset",
        title: i18n.t("ui.tool.newContextWindow"),
        subtitle: newContextWindowSubtitle(metadata, i18n),
      }
    case "schedule_cron":
      return {
        icon: "clock",
        title: i18n.t("ui.tool.schedule"),
        subtitle: scheduleSubtitle(input, metadata, i18n),
      }
    default:
      return {
        icon: "mcp",
        title: tool,
      }
  }
}

function urls(text: string | undefined) {
  if (!text) return []
  const seen = new Set<string>()
  return [...text.matchAll(/https?:\/\/[^\s<>"'`)\]]+/g)]
    .map((item) => item[0].replace(/[),.;:!?]+$/g, ""))
    .filter((item) => {
      if (seen.has(item)) return false
      seen.add(item)
      return true
    })
}

function sessionLink(id: string | undefined, href?: (id: string) => string | undefined) {
  if (!id) return undefined
  return href?.(id)
}

function taskSession(
  input: Record<string, any>,
  parentID: string | undefined,
  sessions: Session[] | undefined,
  agents?: readonly { name: string; color?: string }[],
) {
  if (!parentID) return undefined
  const description = typeof input.description === "string" ? input.description : ""
  const agent = taskAgent(input.subagent_type, agents).name
  return (sessions ?? [])
    .filter((session) => session.parentID === parentID && !session.time?.archived)
    .filter((session) => (description ? session.title.startsWith(description) : true))
    .filter((session) => (agent ? session.title.includes(`@${agent}`) : true))
    .sort((a, b) => (b.time.created ?? 0) - (a.time.created ?? 0))[0]?.id
}

function list<T>(value: T[] | undefined | null, fallback: T[]) {
  if (Array.isArray(value)) return value
  return fallback
}

function same<T>(a: readonly T[] | undefined, b: readonly T[] | undefined) {
  if (a === b) return true
  if (!a || !b) return false
  if (a.length !== b.length) return false
  return a.every((x, i) => x === b[i])
}

export type PartRef = {
  messageID: string
  partID: string
}

export type PartGroup =
  | {
      key: string
      type: "part"
      ref: PartRef
    }
  | {
      key: string
      type: "context"
      refs: PartRef[]
    }
  | {
      key: string
      type: "tool-error"
      refs: PartRef[]
    }

function sameRef(a: PartRef, b: PartRef) {
  return a.messageID === b.messageID && a.partID === b.partID
}

function sameGroup(a: PartGroup, b: PartGroup) {
  if (a === b) return true
  if (a.key !== b.key) return false
  if (a.type !== b.type) return false
  if (a.type === "part") {
    if (b.type !== "part") return false
    return sameRef(a.ref, b.ref)
  }
  if (b.type !== a.type) return false
  if (a.refs.length !== b.refs.length) return false
  return a.refs.every((ref, i) => sameRef(ref, b.refs[i]!))
}

export function sameGroups(a: readonly PartGroup[] | undefined, b: readonly PartGroup[] | undefined) {
  if (a === b) return true
  if (!a || !b) return false
  if (a.length !== b.length) return false
  return a.every((item, i) => sameGroup(item, b[i]!))
}

function isToolError(part: PartType): boolean {
  if (part.type !== "tool") return false
  if (part.state.status !== "error") return false
  const err = (part.state as { error?: unknown }).error
  if (typeof err === "string" && part.tool === "question" && err.includes("dismissed this question")) return false
  return true
}

export function groupParts(parts: { messageID: string; part: PartType }[]) {
  const result: PartGroup[] = []
  let contextStart = -1
  let errorStart = -1

  const single = (item: { messageID: string; part: PartType }) => ({
    key: `part:${item.messageID}:${item.part.id}`,
    type: "part" as const,
    ref: {
      messageID: item.messageID,
      partID: item.part.id,
    },
  })

  const flushContext = (end: number) => {
    if (contextStart < 0) return
    const first = parts[contextStart]
    const last = parts[end]
    if (!first || !last) {
      contextStart = -1
      return
    }
    // A lone tool call stays its own row, showing the file it touched. Only an
    // actual run of them collapses behind one summary row.
    if (end === contextStart) {
      result.push(single(first))
      contextStart = -1
      return
    }
    result.push({
      key: `context:${first.part.id}`,
      type: "context",
      refs: parts.slice(contextStart, end + 1).map((item) => ({
        messageID: item.messageID,
        partID: item.part.id,
      })),
    })
    contextStart = -1
  }

  const flushError = (end: number) => {
    if (errorStart < 0) return
    const first = parts[errorStart]
    const last = parts[end]
    if (!first || !last) {
      errorStart = -1
      return
    }
    result.push({
      key: `tool-error:${first.part.id}`,
      type: "tool-error",
      refs: parts.slice(errorStart, end + 1).map((item) => ({
        messageID: item.messageID,
        partID: item.part.id,
      })),
    })
    errorStart = -1
  }

  parts.forEach((item, index) => {
    // A failure that belongs to a run is read inside it — the group holds itself
    // open while it has one. Only a failure with no run to belong to, like a
    // question that errored, gets the standalone error row.
    if (isToolError(item.part) && !groupableTool(item.part)) {
      flushContext(index - 1)
      if (errorStart < 0) {
        errorStart = index
      }
      return
    }

    flushError(index - 1)

    if (groupableTool(item.part)) {
      if (contextStart < 0) {
        contextStart = index
        return
      }
      // The run so far already earned its own summary row: it is full. Close it
      // here and let this call open the next one.
      if (
        toolGroupBreaks(
          parts.slice(contextStart, index).flatMap((entry) => (groupableTool(entry.part) ? [entry.part] : [])),
        )
      ) {
        flushContext(index - 1)
        contextStart = index
      }
      return
    }

    flushContext(index - 1)
    result.push(single(item))
  })

  flushContext(parts.length - 1)
  flushError(parts.length - 1)
  return result
}

function index<T extends { id: string }>(items: readonly T[]) {
  return new Map(items.map((item) => [item.id, item] as const))
}

export function renderable(part: PartType, showReasoningSummaries = true) {
  if (part.type === "tool") {
    if (HIDDEN_TOOLS.has(part.tool)) return false
    if (part.tool === "question") return part.state.status !== "pending" && part.state.status !== "running"
    return true
  }
  if (part.type === "text") return !!part.text?.trim()
  if (part.type === "reasoning") return showReasoningSummaries && !!part.text?.trim()
  return !!PART_MAPPING[part.type]
}

export { partDefaultOpen } from "./part-default-open"

export function AssistantParts(props: {
  messages: AssistantMessage[]
  showAssistantCopyPartID?: string | null
  turnDurationMs?: number
  useV2Actions?: boolean
  working?: boolean
  showReasoningSummaries?: boolean
  shellToolDefaultOpen?: boolean
  editToolDefaultOpen?: boolean
}) {
  const data = useData()
  const emptyParts: PartType[] = []
  const emptyTools: ToolPart[] = []
  const msgs = createMemo(() => index(props.messages))
  const part = createMemo(
    () =>
      new Map(
        props.messages.map((message) => [message.id, index(list(data.store.part?.[message.id], emptyParts))] as const),
      ),
  )

  const grouped = createMemo(
    () =>
      groupParts(
        props.messages.flatMap((message) =>
          list(data.store.part?.[message.id], emptyParts)
            .filter((part) => renderable(part, props.showReasoningSummaries ?? true))
            .map((part) => ({
              messageID: message.id,
              part,
            })),
        ),
      ),
    [] as PartGroup[],
    { equals: sameGroups },
  )

  const last = createMemo(() => grouped().at(-1)?.key)

  return (
    <Index each={grouped()}>
      {(entryAccessor) => {
        const entryType = createMemo(() => entryAccessor().type)

        return (
          <Switch>
            <Match when={entryType() === "context"}>
              {(() => {
                const parts = createMemo(
                  () => {
                    const entry = entryAccessor()
                    if (entry.type !== "context") return emptyTools
                    return entry.refs
                      .map((ref) => part().get(ref.messageID)?.get(ref.partID))
                      .filter((part): part is ToolPart => !!part && groupableTool(part))
                  },
                  emptyTools,
                  { equals: same },
                )
                const busy = createMemo(() => props.working && last() === entryAccessor().key)
                const defaultOpen = createMemo(() =>
                  parts().some((item) => partDefaultOpen(item, props.shellToolDefaultOpen, props.editToolDefaultOpen)),
                )

                return (
                  <Show when={parts().length > 0}>
                    <ContextToolGroup
                      parts={parts()}
                      busy={busy()}
                      defaultOpen={defaultOpen()}
                      renderPart={(part) => (
                        <Show when={msgs().get(part().messageID)}>
                          {(message) => (
                            <Part
                              part={part()}
                              message={message()}
                              turnDurationMs={props.turnDurationMs}
                              useV2Actions={props.useV2Actions}
                              defaultOpen={partDefaultOpen(
                                part(),
                                props.shellToolDefaultOpen,
                                props.editToolDefaultOpen,
                              )}
                            />
                          )}
                        </Show>
                      )}
                    />
                  </Show>
                )
              })()}
            </Match>
            <Match when={entryType() === "tool-error"}>
              {(() => {
                const entry = entryAccessor()
                if (entry.type !== "tool-error") return
                return (
                  <div data-component="tool-error-group">
                    <Index each={entry.refs}>
                      {(ref) => {
                        const message = createMemo(() => msgs().get(ref().messageID))
                        const item = createMemo(() => part().get(ref().messageID)?.get(ref().partID))
                        return (
                          <Show when={message() && item()}>
                            <div data-slot="tool-error-group-item">
                              <Part
                                part={item()!}
                                message={message()!}
                                showAssistantCopyPartID={props.showAssistantCopyPartID}
                                turnDurationMs={props.turnDurationMs}
                                useV2Actions={props.useV2Actions}
                                defaultOpen={partDefaultOpen(
                                  item()!,
                                  props.shellToolDefaultOpen,
                                  props.editToolDefaultOpen,
                                )}
                              />
                            </div>
                          </Show>
                        )
                      }}
                    </Index>
                  </div>
                )
              })()}
            </Match>
            <Match when={entryType() === "part"}>
              {(() => {
                const message = createMemo(() => {
                  const entry = entryAccessor()
                  if (entry.type !== "part") return
                  return msgs().get(entry.ref.messageID)
                })
                const item = createMemo(() => {
                  const entry = entryAccessor()
                  if (entry.type !== "part") return
                  return part().get(entry.ref.messageID)?.get(entry.ref.partID)
                })

                return (
                  <Show when={message()}>
                    <Show when={item()}>
                      <Part
                        part={item()!}
                        message={message()!}
                        showAssistantCopyPartID={props.showAssistantCopyPartID}
                        turnDurationMs={props.turnDurationMs}
                        useV2Actions={props.useV2Actions}
                        defaultOpen={partDefaultOpen(item()!, props.shellToolDefaultOpen, props.editToolDefaultOpen)}
                      />
                    </Show>
                  </Show>
                )
              })()}
            </Match>
          </Switch>
        )
      }}
    </Index>
  )
}

function contextToolDetail(part: ToolPart): string | undefined {
  const info = getToolInfo(
    part.tool,
    part.state.input ?? {},
    "metadata" in part.state ? part.state.metadata : undefined,
  )
  if (info.subtitle) return info.subtitle
  if (part.state.status === "error") return part.state.error
  if ((part.state.status === "running" || part.state.status === "completed") && part.state.title)
    return part.state.title
  const description = part.state.input?.description
  if (typeof description === "string") return description
  return undefined
}

function contextToolTrigger(part: ToolPart, i18n: ReturnType<typeof useI18n>) {
  const input = (part.state.input ?? {}) as Record<string, unknown>
  const path = typeof input.path === "string" ? input.path : "/"
  const filePath = typeof input.filePath === "string" ? input.filePath : undefined
  const pattern = typeof input.pattern === "string" ? input.pattern : undefined
  const include = typeof input.include === "string" ? input.include : undefined

  switch (part.tool) {
    case "read": {
      const metadata = ("metadata" in part.state ? part.state.metadata : undefined) as
        | Record<string, unknown>
        | undefined
      return {
        title: i18n.t("ui.tool.read"),
        subtitle: filePath ? readSubtitle(getFilename(filePath), [readRange(input, metadata, i18n)]) : "",
        args: [],
      }
    }
    case "list":
      return {
        title: i18n.t("ui.tool.list"),
        subtitle: getDirectory(path),
      }
    case "glob":
      return {
        title: i18n.t("ui.tool.search"),
        subtitle: searchSubtitle(pattern, path, i18n) ?? "",
        args: [],
      }
    case "grep": {
      const args: string[] = []
      const filter = include ?? (typeof input.glob === "string" ? input.glob : undefined)
      if (filter) args.push("include=" + filter)
      if (typeof input.type === "string") args.push("type=" + input.type)
      if (typeof input.output_mode === "string" && input.output_mode !== "content") args.push(input.output_mode)
      return {
        title: i18n.t("ui.tool.search"),
        subtitle: searchSubtitle(pattern, path, i18n) ?? "",
        args,
      }
    }
    default: {
      const info = getToolInfo(part.tool, input, "metadata" in part.state ? part.state.metadata : undefined)
      return {
        title: info.title,
        subtitle: info.subtitle || contextToolDetail(part),
        args: [],
      }
    }
  }
}

export function WebGlobeIcon(props: { size?: number; class?: string }) {
  const id1 = createUniqueId()
  const id2 = createUniqueId()
  const id3 = createUniqueId()
  const id4 = createUniqueId()
  const id5 = createUniqueId()
  const id6 = createUniqueId()
  const id7 = createUniqueId()

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={props.size ?? 14}
      height={props.size ?? 14}
      viewBox="0 0 24 24"
      class={props.class}
      style={{ display: "inline-block", "vertical-align": "middle", "flex-shrink": "0" }}
    >
      <defs>
        <linearGradient id={id1} x1="4.929" x2="19.071" y1="4.929" y2="19.071" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
        </linearGradient>
        <linearGradient id={id2} x1="4.929" x2="19.071" y1="4.929" y2="19.071" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
          <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
          <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
        </linearGradient>
        <linearGradient id={id3} x1="9.077" x2="13.116" y1="12.736" y2="16.775" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
          <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
        </linearGradient>
        <linearGradient id={id4} x1="12.638" x2="13.857" y1="18.485" y2="19.703" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
          <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
        </linearGradient>
        <linearGradient id={id5} x1="17.398" x2="20.297" y1="14.933" y2="17.832" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
          <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
        </linearGradient>
        <linearGradient id={id6} x1="14.085" x2="21.913" y1="3.597" y2="11.425" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
          <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
        </linearGradient>
        <linearGradient id={id7} x1="4.692" x2="9.731" y1="5.166" y2="10.205" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
          <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12" r="10" fill={`url(#${id1})`} />
      <path fill={`url(#${id2})`} d="M12,2.5c5.238,0,9.5,4.262,9.5,9.5s-4.262,9.5-9.5,9.5S2.5,17.238,2.5,12S6.762,2.5,12,2.5 M12,2C6.478,2,2,6.477,2,12s4.478,10,10,10s10-4.477,10-10S17.522,2,12,2L12,2z" />
      <path fill={`url(#${id3})`} d="M10.224,12.002c-0.164-0.014-0.33,0.043-0.451,0.161l-1.395,1.274 C8.137,13.657,8,13.965,8,14.287v1.197c0,0.317,0.132,0.62,0.366,0.839l0.258,0.242c0.229,0.235,0.613,0.23,0.835-0.01l0.41-0.444 c0.108-0.117,0.261-0.183,0.422-0.183h0.486c0.161,0,0.314,0.067,0.422,0.184l0.652,0.705C11.959,16.934,12.112,17,12.273,17h0.379 c0.219,0,0.419-0.124,0.514-0.32l0.739-1.519c0.063-0.129,0.073-0.276,0.029-0.412l-0.656-2.023 c-0.125-0.387-0.614-0.518-0.922-0.248c-0.162,0.142-0.39,0.181-0.591,0.103l-1.38-0.541C10.333,12.019,10.278,12.007,10.224,12.002 z" />
      <path fill={`url(#${id4})`} d="M13.867,17.991c-0.109-0.02-0.225,0-0.326,0.065l-1.298,0.838 c-0.142,0.091-0.228,0.256-0.228,0.433v0.151c0,0.356,0.336,0.601,0.646,0.47l1.554-0.653c0.298-0.125,0.395-0.523,0.193-0.788 l-0.256-0.337C14.079,18.072,13.976,18.011,13.867,17.991z" />
      <path fill={`url(#${id5})`} d="M21.903,13.322L21.903,13.322c-0.253-0.202-0.587-0.27-0.898-0.181l-2.254,0.64 c-0.459,0.136-0.769,0.518-0.769,0.949v1.865c0,0.265,0.026,0.51-0.185,0.698l-0.466,0.414C17.119,17.895,17,18.149,17,18.414v2.237 C19.623,19.131,21.487,16.458,21.903,13.322z" />
      <path fill={`url(#${id6})`} d="M17.982,4h-3.834C13.514,4,13,4.528,13,5.179c0,0.651,0.514,1.179,1.147,1.179h0.672 c0.304,0,0.596,0.124,0.811,0.345l0.651,0.669c0.215,0.221,0.336,0.521,0.336,0.834V9.27c0,0.313,0.121,0.613,0.336,0.834 l2.191,1.772c1.393,0.845,2.405-0.03,2.823-0.518C21.776,8.346,20.255,5.703,17.982,4z" />
      <path fill={`url(#${id7})`} d="M2,12c0,0.338,0.018,0.671,0.05,1H2.37c0.459,0,0.83-0.372,0.83-0.83v-0.833 c0-0.337,0.161-0.654,0.433-0.853l0.001-0.001c0.684-0.5,1.648-0.031,1.678,0.815l0.023,0.637C5.372,12.534,5.867,13,6.467,13 C7.093,13,7.6,12.492,7.6,11.867V9.7c0-0.608,0.492-1.1,1.1-1.1h0.427c0.979,0,1.773-0.794,1.773-1.773V5.671 c0-0.59,0.112-1.175,0.329-1.723L12,2C6.478,2,2,6.477,2,12z" />
    </svg>
  )
}

function ExaOutput(props: { output?: string }) {
  const links = createMemo(() => urls(props.output))

  return (
    <Show when={links().length > 0}>
      <div data-component="exa-tool-output">
        <div data-slot="exa-tool-links">
          <For each={links()}>
            {(url) => (
              <a
                data-slot="exa-tool-link"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => event.stopPropagation()}
              >
                <WebGlobeIcon size={14} class="shrink-0" />
                <span class="truncate">{url}</span>
              </a>
            )}
          </For>
        </div>
      </div>
    </Show>
  )
}

export function registerPartComponent(type: string, component: PartComponent) {
  PART_MAPPING[type] = component
}

export function Message(props: MessageProps) {
  return (
    <Switch>
      <Match when={props.message.role === "user" && props.message}>
        {(userMessage) => (
          <UserMessageDisplay
            message={userMessage() as UserMessage}
            parts={props.parts}
            actions={props.actions}
            markdownText={props.markdownUserText}
            useV2Actions={props.useV2Actions}
            comments={props.comments}
          />
        )}
      </Match>
      <Match when={props.message.role === "assistant" && props.message}>
        {(assistantMessage) => (
          <AssistantMessageDisplay
            message={assistantMessage() as AssistantMessage}
            parts={props.parts}
            showAssistantCopyPartID={props.showAssistantCopyPartID}
            showReasoningSummaries={props.showReasoningSummaries}
            useV2Actions={props.useV2Actions}
          />
        )}
      </Match>
    </Switch>
  )
}

export function AssistantMessageDisplay(props: {
  message: AssistantMessage
  parts: PartType[]
  showAssistantCopyPartID?: string | null
  showReasoningSummaries?: boolean
  useV2Actions?: boolean
}) {
  const emptyTools: ToolPart[] = []
  const part = createMemo(() => index(props.parts))
  const grouped = createMemo(
    () =>
      groupParts(
        props.parts
          .filter((part) => renderable(part, props.showReasoningSummaries ?? true))
          .map((part) => ({
            messageID: props.message.id,
            part,
          })),
      ),
    [] as PartGroup[],
    { equals: sameGroups },
  )

  return (
    <Index each={grouped()}>
      {(entryAccessor) => {
        const entryType = createMemo(() => entryAccessor().type)

        return (
          <Switch>
            <Match when={entryType() === "context"}>
              {(() => {
                const parts = createMemo(
                  () => {
                    const entry = entryAccessor()
                    if (entry.type !== "context") return emptyTools
                    return entry.refs
                      .map((ref) => part().get(ref.partID))
                      .filter((part): part is ToolPart => !!part && groupableTool(part))
                  },
                  emptyTools,
                  { equals: same },
                )

                return (
                  <Show when={parts().length > 0}>
                    <ContextToolGroup
                      parts={parts()}
                      renderPart={(part) => (
                        <Part part={part()} message={props.message} useV2Actions={props.useV2Actions} />
                      )}
                    />
                  </Show>
                )
              })()}
            </Match>
            <Match when={entryType() === "tool-error"}>
              {(() => {
                const entry = entryAccessor()
                if (entry.type !== "tool-error") return
                return (
                  <div data-component="tool-error-group">
                    <Index each={entry.refs}>
                      {(ref) => {
                        const item = createMemo(() => part().get(ref().partID))
                        return (
                          <Show when={item()}>
                            <div data-slot="tool-error-group-item">
                              <Part
                                part={item()!}
                                message={props.message}
                                showAssistantCopyPartID={props.showAssistantCopyPartID}
                                useV2Actions={props.useV2Actions}
                              />
                            </div>
                          </Show>
                        )
                      }}
                    </Index>
                  </div>
                )
              })()}
            </Match>
            <Match when={entryType() === "part"}>
              {(() => {
                const item = createMemo(() => {
                  const entry = entryAccessor()
                  if (entry.type !== "part") return
                  return part().get(entry.ref.partID)
                })

                return (
                  <Show when={item()}>
                    <Part
                      part={item()!}
                      message={props.message}
                      showAssistantCopyPartID={props.showAssistantCopyPartID}
                      useV2Actions={props.useV2Actions}
                    />
                  </Show>
                )
              })()}
            </Match>
          </Switch>
        )
      }}
    </Index>
  )
}

export function ContextToolGroup(props: {
  parts: ToolPart[]
  busy?: boolean
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  onSizeChange?: () => void
  renderPart?: (part: Accessor<ToolPart>, index: number) => JSX.Element
}) {
  const i18n = useI18n()
  const [localOpen, setLocalOpen] = createSignal<boolean>()
  const pending = createMemo(
    () =>
      !!props.busy || props.parts.some((part) => part.state.status === "pending" || part.state.status === "running"),
  )
  // Until someone touches the caret the group follows the run: open while the
  // calls are still landing, collapsed to its summary once they are done. A
  // supplied default overrides that, latched to the first answer the run gave.
  const latchedOpen = createGroupOpenLatch()
  // A failure outranks the latch. The latch decides on the group's first render,
  // before any call has come back, so a run that starts as reads latches shut and
  // stays shut — and the heading it collapses to names the lead call, never the
  // error, so the only sign of the failure was a caret nobody had reason to open.
  // This is what lets the run keep its failures instead of splitting at them: the
  // error is on screen without a row of its own. An explicit prop and the reader's
  // own click still win.
  const failed = createMemo(() => props.parts.some(toolFailed))
  const open = () =>
    props.open ?? localOpen() ?? (failed() || (latchedOpen(props.parts.length, props.defaultOpen) ?? pending()))
  const summary = createMemo(() => toolGroupSummary(props.parts, i18n, pending()))
  const handleOpenChange = (value: boolean) => {
    if (props.open === undefined) setLocalOpen(value)
    props.onOpenChange?.(value)
    props.onSizeChange?.()
  }

  // The run collapses itself once the last call lands, so the height it reports
  // to the virtualizer has to be re-read even when nobody clicked the caret.
  createEffect(
    (previous: boolean | undefined) => {
      const value = open()
      if (previous !== undefined && previous !== value) props.onSizeChange?.()
      return value
    },
    undefined as boolean | undefined,
  )

  const SPRING = { type: "spring" as const, visualDuration: 0.35, bounce: 0 }
  let contentRef: HTMLDivElement | undefined
  let heightAnim: AnimationPlaybackControls | undefined
  let sizeFrame: number | undefined
  const initialOpen = open()
  const notifySize = () => {
    if (sizeFrame !== undefined) cancelAnimationFrame(sizeFrame)
    sizeFrame = requestAnimationFrame(() => {
      sizeFrame = undefined
      props.onSizeChange?.()
    })
  }

  createEffect(
    on(
      open,
      (isOpen) => {
        if (!contentRef) {
          notifySize()
          return
        }
        heightAnim?.stop()
        if (isOpen) {
          contentRef.style.overflow = "hidden"
          heightAnim = animate(contentRef, { height: "auto" }, SPRING)
          void heightAnim.finished.then(() => {
            if (!contentRef || !open()) return
            contentRef.style.overflow = "visible"
            contentRef.style.height = "auto"
            notifySize()
          })
        } else {
          contentRef.style.overflow = "hidden"
          heightAnim = animate(contentRef, { height: "0px" }, SPRING)
          void heightAnim.finished.then(() => {
            if (open()) return
            notifySize()
          })
        }
      },
      { defer: true },
    ),
  )

  onCleanup(() => {
    heightAnim?.stop()
    if (sizeFrame !== undefined) cancelAnimationFrame(sizeFrame)
  })

  return (
    <Collapsible
      open={open()}
      onOpenChange={handleOpenChange}
      variant="ghost"
      class="tool-collapsible"
      data-scope="tool-group"
      data-timeline-part-ids={props.parts.map((part) => part.id).join(",")}
    >
      <Collapsible.Trigger>
        <div data-component="context-tool-group-trigger">
          <span data-slot="context-tool-group-title">
            <span data-slot="context-tool-group-verb">
              <TextShimmer text={summary().verb} active={pending()} />
            </span>
            <Show when={summary().target}>
              <span data-slot="context-tool-group-target">{summary().target}</span>
            </Show>
          </span>
          <Show when={summary().changes.length > 0}>
            <span data-slot="context-tool-group-changes">
              <DiffChanges changes={summary().changes} />
            </span>
          </Show>
          <Collapsible.Arrow />
        </div>
      </Collapsible.Trigger>
      <div
        ref={contentRef}
        data-slot="collapsible-content"
        data-animated
        style={{
          height: initialOpen ? "auto" : "0px",
          overflow: initialOpen ? "visible" : "hidden",
        }}
      >
        <div data-component="context-tool-group-list">
          <Index each={props.parts}>
            {(partAccessor, index) => {
              // Built once for the row: the callback keeps the accessor, so the
              // real tool card stays live without remounting on every update.
              const rendered = props.renderPart?.(partAccessor, index)
              const trigger = createMemo(() => contextToolTrigger(partAccessor(), i18n))
              const running = createMemo(
                () => partAccessor().state.status === "pending" || partAccessor().state.status === "running",
              )
              return (
                <div data-slot="context-tool-group-item">
                  <Show
                    when={rendered}
                    fallback={
                      <div data-component="tool-trigger">
                        <div data-slot="basic-tool-tool-trigger-content">
                          <div data-slot="basic-tool-tool-info">
                            <div data-slot="basic-tool-tool-info-structured">
                              <div data-slot="basic-tool-tool-info-main">
                                <span data-slot="basic-tool-tool-title">
                                  <TextShimmer text={trigger().title} active={running()} />
                                </span>
                                <Show when={trigger().subtitle}>
                                  <span data-slot="basic-tool-tool-subtitle">{trigger().subtitle}</span>
                                </Show>
                                <Show when={trigger().args?.length}>
                                  <For each={trigger().args}>
                                    {(arg) => <span data-slot="basic-tool-tool-arg">{arg}</span>}
                                  </For>
                                </Show>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    }
                  >
                    {rendered}
                  </Show>
                </div>
              )
            }}
          </Index>
        </div>
      </div>
    </Collapsible>
  )
}

function UserMessageComments(props: { comments: UserMessageComment[]; bounded: boolean }) {
  const i18n = useI18n()
  const [state, setState] = createStore({ expanded: false })
  const comments = createMemo(() => (props.bounded && !state.expanded ? props.comments.slice(0, 5) : props.comments))

  return (
    <div data-slot="user-message-comments" data-bounded={props.bounded ? "true" : undefined}>
      <For each={comments()}>
        {(comment) => (
          <CommentCardV2
            comment={comment.comment}
            path={comment.path}
            selection={comment.selection}
            title={comment.comment}
            tooltip
            wide
          />
        )}
      </For>
      <Show when={props.bounded && props.comments.length > 5 && !state.expanded}>
        <ButtonV2 size="small" variant="ghost-muted" onClick={() => setState("expanded", true)}>
          {i18n.t("ui.common.showMore")}
        </ButtonV2>
      </Show>
    </div>
  )
}

export function UserMessageDisplay(props: {
  message: UserMessage
  parts: PartType[]
  actions?: UserActions
  markdownText?: boolean
  useV2Actions?: boolean
  comments?: UserMessageComment[]
}) {
  const data = useData()
  const dialog = useDialog()
  const i18n = useI18n()
  const [state, setState] = createStore({
    copied: false,
    busy: false,
  })
  const copied = () => state.copied
  const busy = () => state.busy

  const textPart = createMemo(
    () => props.parts?.find((p) => p.type === "text" && !(p as TextPart).synthetic) as TextPart | undefined,
  )

  const text = createMemo(() => textPart()?.text || "")

  const files = createMemo(() => (props.parts?.filter((p) => p.type === "file") as FilePart[]) ?? [])

  const attachments = createMemo(() => files().filter(attached))

  const messageComments = createMemo(() => (newLayout() ? (props.comments ?? []) : []))

  const inlineFiles = createMemo(() => files().filter(inline))

  const agents = createMemo(() => (props.parts?.filter((p) => p.type === "agent") as AgentPart[]) ?? [])

  const model = createMemo(() => {
    const providerID = props.message.model?.providerID
    const modelID = props.message.model?.modelID
    if (!providerID || !modelID) return ""
    const match = data.store.provider?.all?.get(providerID)
    return match?.models?.[modelID]?.name ?? modelID
  })
  const timefmt = createMemo(() => new Intl.DateTimeFormat(i18n.locale(), { timeStyle: "short" }))

  const stamp = createMemo(() => {
    const created = props.message.time?.created
    if (typeof created !== "number") return ""
    return timefmt().format(created)
  })

  const metaHead = createMemo(() => "")
  const metaTail = createMemo(() => "")

  const openImagePreview = (url: string, alt?: string) => {
    dialog.show(() => <ImagePreview src={url} alt={alt} />)
  }

  const handleCopy = async () => {
    const content = text()
    if (!content) return
    if (await writeClipboard(content)) {
      setState("copied", true)
      setTimeout(() => setState("copied", false), 2000)
    }
  }

  const revert = () => {
    const act = props.actions?.revert
    if (!act || busy()) return
    setState("busy", true)
    void Promise.resolve()
      .then(() =>
        act({
          sessionID: props.message.sessionID,
          messageID: props.message.id,
        }),
      )
      .finally(() => setState("busy", false))
  }

  const renderAttachments = () => (
    <Show when={attachments().length > 0}>
      <div data-slot="user-message-attachments">
        <For each={attachments()}>
          {(file) => {
            const type = kind(file)
            const name = file.filename ?? i18n.t("ui.message.attachment.alt")

            return (
              <Show
                when={newLayout() && type === "file"}
                fallback={
                  <div
                    data-slot="user-message-attachment"
                    data-type={type}
                    data-clickable={type === "image" ? "true" : undefined}
                    title={type === "file" ? name : undefined}
                    onClick={() => {
                      if (type === "image") openImagePreview(file.url, name)
                    }}
                  >
                    <Show
                      when={type === "image"}
                      fallback={
                        <div data-slot="user-message-attachment-file">
                          <FileIcon node={{ path: name, type: "file" }} />
                          <span data-slot="user-message-attachment-name">{name}</span>
                        </div>
                      }
                    >
                      <img data-slot="user-message-attachment-image" src={file.url} alt={name} />
                    </Show>
                  </div>
                }
              >
                <AttachmentCardV2
                  title={getFilename(name)}
                  hover={name}
                  clickable={!!props.actions?.openAttachment}
                  onClick={() => props.actions?.openAttachment?.(file)}
                >
                  {typeLabel(name, file.mime, i18n.t("ui.common.file"))}
                </AttachmentCardV2>
              </Show>
            )
          }}
        </For>
      </div>
    </Show>
  )

  return (
    <div data-component="user-message" data-timeline-part-id={textPart()?.id}>
      <Show when={!props.useV2Actions}>{renderAttachments()}</Show>
      <Show
        when={text()}
        fallback={
          <Show when={messageComments().length > 0}>
            <UserMessageComments comments={messageComments()} bounded={false} />
          </Show>
        }
      >
        <div data-slot="user-message-body">
          <div
            data-slot="user-message-text"
            dir="auto"
            data-comments={messageComments().length > 0 ? "true" : undefined}
          >
            <Show
              when={props.markdownText}
              fallback={<HighlightedText text={text()} references={inlineFiles()} agents={agents()} />}
            >
              <Markdown text={text()} cacheKey={textPart()?.id} />
            </Show>
            <Show when={messageComments().length > 0}>
              <UserMessageComments comments={messageComments()} bounded />
            </Show>
          </div>
        </div>
      </Show>
      <Show when={props.useV2Actions}>{renderAttachments()}</Show>
      <Show when={text() || (props.useV2Actions && messageComments().length > 0)}>
        <div data-slot="user-message-copy-wrapper">
          <Show when={metaHead() || metaTail()}>
            <span data-slot="user-message-meta-wrap">
              <Show when={metaHead()}>
                <span data-slot="user-message-meta" class="text-12-regular text-text-weak cursor-default">
                  {metaHead()}
                </span>
              </Show>
              <Show when={metaHead() && metaTail()}>
                <span data-slot="user-message-meta-sep" class="text-12-regular text-text-weak cursor-default">
                  {"\u00A0\u00B7\u00A0"}
                </span>
              </Show>
              <Show when={metaTail()}>
                <span data-slot="user-message-meta-tail" class="text-12-regular text-text-weak cursor-default">
                  {metaTail()}
                </span>
              </Show>
            </span>
          </Show>
          <Show when={props.actions?.revert}>
            <MessageActionButton
              icon="reset"
              label={i18n.t("ui.message.revertMessage")}
              useV2={props.useV2Actions}
              disabled={!!busy()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.stopPropagation()
                revert()
              }}
              aria-label={i18n.t("ui.message.revertMessage")}
            />
          </Show>
          <Show when={text()}>
            <MessageActionButton
              icon={copied() ? "check" : "copy"}
              label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copyMessage")}
              useV2={props.useV2Actions}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.stopPropagation()
                void handleCopy()
              }}
              aria-label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copyMessage")}
            />
          </Show>
        </div>
      </Show>
    </div>
  )
}

type HighlightSegment = { text: string; type?: "file" | "agent" }

function HighlightedText(props: { text: string; references: FilePart[]; agents: AgentPart[] }) {
  const segments = createMemo(() => {
    const text = props.text

    const allRefs: { start: number; end: number; type: "file" | "agent" }[] = [
      ...props.references
        .filter((r) => r.source?.text?.start !== undefined && r.source?.text?.end !== undefined)
        .map((r) => ({ start: r.source!.text!.start, end: r.source!.text!.end, type: "file" as const })),
      ...props.agents
        .filter((a) => a.source?.start !== undefined && a.source?.end !== undefined)
        .map((a) => ({ start: a.source!.start, end: a.source!.end, type: "agent" as const })),
    ].sort((a, b) => a.start - b.start)

    const result: HighlightSegment[] = []
    let lastIndex = 0

    for (const ref of allRefs) {
      if (ref.start < lastIndex) continue

      if (ref.start > lastIndex) {
        result.push({ text: text.slice(lastIndex, ref.start) })
      }

      result.push({ text: text.slice(ref.start, ref.end), type: ref.type })
      lastIndex = ref.end
    }

    if (lastIndex < text.length) {
      result.push({ text: text.slice(lastIndex) })
    }

    return result
  })

  return <For each={segments()}>{(segment) => <span data-highlight={segment.type}>{segment.text}</span>}</For>
}

export function Part(props: MessagePartProps) {
  const component = createMemo(() => PART_MAPPING[props.part.type])
  return (
    <Show when={component()}>
      <Dynamic
        component={component()}
        part={props.part}
        message={props.message}
        hideDetails={props.hideDetails}
        defaultOpen={props.defaultOpen}
        toolOpen={props.toolOpen}
        onToolOpenChange={props.onToolOpenChange}
        deferToolContent={props.deferToolContent}
        virtualizeDiff={props.virtualizeDiff}
        onContentRendered={props.onContentRendered}
        showAssistantCopyPartID={props.showAssistantCopyPartID}
        turnDurationMs={props.turnDurationMs}
        useV2Actions={props.useV2Actions}
      />
    </Show>
  )
}

export interface ToolProps {
  input: Record<string, any>
  metadata: Record<string, any>
  tool: string
  partID?: string
  sessionID?: string
  output?: string
  status?: string
  hideDetails?: boolean
  defaultOpen?: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  deferContent?: boolean
  virtualizeDiff?: boolean
  onContentRendered?: () => void
  onSizeChange?: () => void
  forceOpen?: boolean
  locked?: boolean
}

export type ToolComponent = Component<ToolProps>

const state: Record<
  string,
  {
    name: string
    render?: ToolComponent
  }
> = {}

export function registerTool(input: { name: string; render?: ToolComponent }) {
  state[input.name] = input
  return input
}

export function getTool(name: string) {
  return state[name === "apply_patch" ? "patch" : name === "bash" ? "shell" : name]?.render
}

export const ToolRegistry = {
  register: registerTool,
  render: getTool,
}

/* One row for a one-file tool: what it did, the file it did it to, and the delta. The
   card's own trigger is already the collapse control, so a file that has nothing but a
   diff under it doesn't need a second header naming it again. The directory stays out —
   the filename is what identifies the change at a glance, and the diff below carries the
   full path in its own header when there is more than one file in play. */
function ToolFileTrigger(props: {
  verb: string
  path: string
  pending?: boolean
  actions?: JSX.Element
  onFileClick?: () => void
}) {
  const filename = createMemo(() => getFilename(props.path))
  const settled = createMemo(() => !props.pending && !!props.path)

  return (
    <div data-component="tool-file-trigger">
      <div data-slot="message-part-title-area">
        <div data-slot="message-part-title">
          <span data-slot="message-part-title-text">
            <TextShimmer text={props.verb} active={!!props.pending} />
          </span>
          <Show when={settled()}>
            <span
              data-slot="message-part-title-filename"
              onClick={(e) => {
                if (props.onFileClick) {
                  e.preventDefault()
                  e.stopPropagation()
                  props.onFileClick()
                }
              }}
              classList={{
                "hover:underline cursor-pointer": !!props.onFileClick,
              }}
            >
              {filename()}
            </span>
          </Show>
        </div>
      </div>
      <div data-slot="message-part-actions">
        <Show when={!props.pending}>{props.actions}</Show>
      </div>
    </div>
  )
}

/* A patch names its own outcome, so the row's verb carries it instead of a separate
   status word repeating what the diff already shows. */
function patchVerbKey(type: string) {
  if (type === "add") return "ui.patch.title.create"
  if (type === "delete") return "ui.patch.title.delete"
  if (type === "move") return "ui.patch.title.move"
  return "ui.messagePart.title.edit"
}

PART_MAPPING["tool"] = function ToolPartDisplay(props) {
  const data = useData()
  const i18n = useI18n()
  const part = () => props.part as ToolPart
  if (HIDDEN_TOOLS.has(part().tool)) return null

  const hideQuestion = createMemo(
    () => part().tool === "question" && (part().state.status === "pending" || part().state.status === "running"),
  )

  const emptyInput: Record<string, any> = {}
  const emptyMetadata: Record<string, any> = {}

  const input = () => part().state?.input ?? emptyInput
  // @ts-expect-error
  const partMetadata = () => part().state?.metadata ?? emptyMetadata
  const taskId = createMemo(() => {
    if (part().tool !== "task") return
    const value = partMetadata().sessionId
    if (typeof value === "string" && value) return value
  })
  const taskHref = createMemo(() => {
    if (part().tool !== "task") return
    return sessionLink(taskId(), data.sessionHref)
  })
  const taskSubtitle = createMemo(() => {
    if (part().tool !== "task") return undefined
    const value = input().description
    if (typeof value === "string" && value) return value
    return taskId()
  })

  const render = createMemo(() => ToolRegistry.render(part().tool) ?? GenericTool)
  const controlledOpen = () => (props.onToolOpenChange ? (props.toolOpen ?? props.defaultOpen) : undefined)
  const handleToolOpenChange = (open: boolean) => props.onToolOpenChange?.(open)

  return (
    <Show when={!hideQuestion()}>
      <div data-component="tool-part-wrapper" data-timeline-part-id={part().id}>
        <Switch>
          <Match when={part().state.status === "error" && (part().state as any).error}>
            {(error) => {
              const cleaned = error().replace("Error: ", "")
              if (part().tool === "question" && cleaned.includes("dismissed this question")) {
                return (
                  <div style="width: 100%; display: flex; justify-content: flex-end;">
                    <span class="text-13-regular text-text-weak cursor-default">
                      {i18n.t("ui.messagePart.questions.dismissed")}
                    </span>
                  </div>
                )
              }
              return (
                <ToolErrorCard
                  tool={part().tool}
                  error={error()}
                  title={
                    part().tool === "websearch" ? webSearchProviderLabel(partMetadata().provider, i18n) : undefined
                  }
                  subtitle={taskSubtitle()}
                  href={taskHref()}
                  onSubtitleClick={(event) => {
                    if (!data.navigateToSession && !data.openChildSession) return
                    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
                    const id = taskId()
                    if (!id) return
                    event.preventDefault()
                    if (data.openChildSession) {
                      data.openChildSession(id)
                    } else {
                      data.navigateToSession?.(id)
                    }
                  }}
                />
              )
            }}
          </Match>
          <Match when={true}>
            <Dynamic
              component={render()}
              input={input()}
              tool={part().tool}
              partID={part().id}
              sessionID={part().sessionID}
              metadata={partMetadata()}
              // @ts-expect-error
              output={part().state.output}
              status={part().state.status}
              hideDetails={props.hideDetails}
              defaultOpen={props.defaultOpen}
              open={controlledOpen()}
              onOpenChange={props.onToolOpenChange ? handleToolOpenChange : undefined}
              deferContent={props.deferToolContent}
              virtualizeDiff={props.virtualizeDiff}
              onContentRendered={props.onContentRendered}
              onSizeChange={props.onContentRendered}
            />
          </Match>
        </Switch>
      </div>
    </Show>
  )
}

/* The compaction glyph — the stacked "folded document" mark shown beside the
   "Session compacted" / "Compacting session…" divider. Uses `currentColor` (like
   WebGlobeIcon) so it inherits the divider label's colour in both themes, and
   createUniqueId for the gradient IDs so several dividers on screen don't share
   (and clobber) one another's gradients. */
export function CompactIcon(props: { size?: number; class?: string }) {
  const id1 = createUniqueId()
  const id2 = createUniqueId()
  const id3 = createUniqueId()
  const id4 = createUniqueId()

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={props.size ?? 14}
      height={props.size ?? 14}
      viewBox="0 0 24 24"
      class={props.class}
      aria-hidden="true"
      style={{ display: "inline-block", "vertical-align": "middle", "flex-shrink": "0" }}
    >
      <defs>
        <linearGradient id={id1} x1="2.629" x2="21.164" y1="3.129" y2="21.664" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".3" />
        </linearGradient>
        <linearGradient id={id2} x1="2.629" x2="21.164" y1="3.129" y2="21.664" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".6" />
          <stop offset=".493" stop-color="currentColor" stop-opacity="0" />
          <stop offset=".997" stop-color="currentColor" stop-opacity=".3" />
        </linearGradient>
        <linearGradient id={id3} x1="4.422" x2="11.957" y1="1.336" y2="8.871" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
          <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
        </linearGradient>
        <linearGradient id={id4} x1="18.75" x2="22.664" y1="16.25" y2="20.164" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color="currentColor" stop-opacity=".7" />
          <stop offset=".519" stop-color="currentColor" stop-opacity=".45" />
          <stop offset="1" stop-color="currentColor" stop-opacity=".55" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${id1})`}
        d="M21,16h-2V6c0-1.657-1.343-3-3-3H4C2.343,3,1,4.343,1,6v1c0,1.105,0.895,2,2,2h1v9 c0,1.657,1.343,3,3,3h14c1.105,0,2-0.895,2-2v-1C23,16.895,22.105,16,21,16z"
      />
      <path
        fill={`url(#${id2})`}
        d="M16,3.5c1.379,0,2.5,1.122,2.5,2.5v10v0.5 H19h2c0.827,0,1.5,0.673,1.5,1.5v1c0,0.827-0.673,1.5-1.5,1.5H7c-1.378,0-2.5-1.121-2.5-2.5V9V8.5H4H3C2.173,8.5,1.5,7.827,1.5,7V6 c0-1.378,1.122-2.5,2.5-2.5H16 M16,3H4C2.343,3,1,4.343,1,6v1c0,1.105,0.895,2,2,2h1v9c0,1.657,1.343,3,3,3h14c1.105,0,2-0.895,2-2 v-1c0-1.105-0.895-2-2-2h-2V6C19,4.343,17.657,3,16,3L16,3z"
      />
      <path
        fill={`url(#${id3})`}
        d="M13,6v1c0,1.105-0.895,2-2,2H3	C1.895,9,1,8.105,1,7V6c0-1.657,1.343-3,3-3h12h0C14.343,3,13,4.343,13,6z"
      />
      <path
        fill={`url(#${id4})`}
        d="M21,16h-2v3c0,1.105,0.895,2,2,2h0	c1.105,0,2-0.895,2-2v-1C23,16.895,22.105,16,21,16z"
      />
    </svg>
  )
}

export function MessageDivider(props: {
  label: string
  icon?: JSX.Element
  align?: "center" | "left"
  /** Colours the icon + label. "danger" = saturated red (compacting in
      progress), "success" = green (compaction done). Omit for the muted default
      used by neutral dividers like "interrupted". */
  tone?: "danger" | "success"
  /** Animate the label with the shimmer used by in-flight tool rows — for the
      "compacting" state, which is still running. */
  shimmer?: boolean
  /** Plain (non-shimmering) text appended after the label — e.g. the elapsed
      clock, kept out of the shimmer so it can tick without re-swapping the line. */
  suffix?: string
}) {
  // "left" aligns the icon+label to the same left edge as a tool row (edit/read
  // file) with a single hairline filling the rest of the row; "center" (default)
  // keeps the symmetric line–label–line divider used elsewhere (e.g. interrupted).
  const align = () => props.align ?? "center"
  // A toned label is emphasised: bigger text and the state colour (the icon uses
  // currentColor, so it takes the same colour). Untoned dividers keep the muted
  // 12px look.
  const labelClass = () =>
    props.tone
      ? "text-14-medium inline-flex items-center gap-1.5"
      : "text-12-regular text-text-weak inline-flex items-center gap-1.5"
  // Saturated ends of the ramp (red-600 / green-600) rather than the softer
  // state-fg tokens, so "compacting"/"compacted" read as vivid, not washed out.
  const labelColor = () =>
    props.tone === "danger"
      ? "var(--v2-red-600)"
      : props.tone === "success"
        ? "var(--v2-green-600)"
        : undefined
  return (
    <div data-component="compaction-part">
      <div data-slot="compaction-part-divider" data-align={align()}>
        {/* Left variant sits like a tool row: just the icon + label, no rules on
            either side. Center variant keeps the symmetric line–label–line. */}
        <Show when={align() === "center"}>
          <span data-slot="compaction-part-line" />
        </Show>
        <span data-slot="compaction-part-label" class={labelClass()} style={{ color: labelColor() }}>
          {props.icon}
          {/* When shimmering, only the static label runs through TextShimmer — a
              changing suffix (the elapsed clock) is kept out so it doesn't force a
              blur/swap of the whole line every second. The shimmer's own red
              colours are set in CSS on the shimmer element (setting them here on
              the parent loses to the component's local var declarations). */}
          <Show when={props.shimmer} fallback={props.label}>
            <TextShimmer text={props.label} active />
          </Show>
          <Show when={props.suffix}>
            <span data-slot="compaction-part-suffix">{props.suffix}</span>
          </Show>
        </span>
        <Show when={align() === "center"}>
          <span data-slot="compaction-part-line" />
        </Show>
      </div>
    </div>
  )
}

PART_MAPPING["compaction"] = function CompactionPartDisplay() {
  const i18n = useI18n()
  return <MessageDivider align="left" tone="success" icon={<CompactIcon />} label={i18n.t("ui.messagePart.compaction")} />
}

/* Whole seconds rendered the way a finished turn renders its duration — "48s", "1m 48s". Shared so
   a clock that is still running and the duration that replaces it cannot drift apart. */
export function formatDurationSeconds(i18n: UiI18n, numfmt: Intl.NumberFormat, total: number) {
  if (total < 60) return i18n.t("ui.message.duration.seconds", { count: numfmt.format(total) })
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return i18n.t("ui.message.duration.minutesSeconds", {
    minutes: numfmt.format(minutes),
    seconds: numfmt.format(seconds),
  })
}

/* The same divider, while the summarisation behind it is still running. Compaction reports no
   progress and takes as long as the conversation is large, so the only honest thing to show is that
   it is under way and for how long — which is also what tells someone waiting on a slow one that it
   has not stalled. It swaps to "Session compacted" when the summary lands.

   The clock lives here and not in the timeline row: rows are keyed and diffed, and a value that
   changed every second would re-diff the row every second (see timeline-row.ts). `onCleanup` is
   scoped to this component, so the interval dies with the row. The label stays one line either way,
   so no row measurement moves while it ticks. */
export function CompactingDivider(props: { startedAt?: number }) {
  const i18n = useI18n()
  const numfmt = createMemo(() => new Intl.NumberFormat(i18n.locale()))
  const appeared = Date.now()
  const [now, setNow] = createSignal(appeared)

  const timer = setInterval(() => setNow(Date.now()), 1000)
  onCleanup(() => clearInterval(timer))

  const elapsed = createMemo(() =>
    formatDurationSeconds(i18n, numfmt(), Math.max(0, Math.round((now() - (props.startedAt ?? appeared)) / 1000))),
  )

  /* The localised string is "Compacting session… · {elapsed}". Pull the static
     verb phrase out of it so only that shimmers (a changing suffix would re-swap
     the whole line every second) and drop the trailing ellipsis/separator. We
     interpolate a marker for {elapsed}, keep the text before it, and strip any
     trailing whitespace / middle-dot / dots — locale-agnostic, so no per-language
     edits. The elapsed then rides along as a plain suffix. */
  const ELAPSED_MARKER = String.fromCharCode(1)
  const phrase = createMemo(() => {
    const full = i18n.t("ui.messagePart.compacting", { elapsed: ELAPSED_MARKER })
    const head = full.split(ELAPSED_MARKER)[0] ?? full
    return head.replace(/[\s·.…]+$/u, "")
  })

  return (
    <MessageDivider
      align="left"
      tone="danger"
      shimmer
      icon={<CompactIcon />}
      label={phrase()}
      suffix={` · ${elapsed()}`}
    />
  )
}

PART_MAPPING["text"] = function TextPartDisplay(props) {
  const data = useData()
  const i18n = useI18n()
  const numfmt = createMemo(() => new Intl.NumberFormat(i18n.locale()))
  const part = () => props.part as TextPart
  const interrupted = createMemo(
    () =>
      props.message.role === "assistant" && (props.message as AssistantMessage).error?.name === "MessageAbortedError",
  )

  const model = createMemo(() => {
    if (props.message.role !== "assistant") return ""
    const message = props.message as AssistantMessage
    const match = data.store.provider?.all?.get(message.providerID)
    return match?.models?.[message.modelID]?.name ?? message.modelID
  })

  const duration = createMemo(() => {
    if (props.message.role !== "assistant") return ""
    const message = props.message as AssistantMessage
    const completed = message.time.completed
    const ms =
      typeof props.turnDurationMs === "number"
        ? props.turnDurationMs
        : typeof completed === "number"
          ? completed - message.time.created
          : -1
    if (!(ms >= 0)) return ""
    return formatDurationSeconds(i18n, numfmt(), Math.round(ms / 1000))
  })

  const meta = createMemo(() => "")

  const streaming = createMemo(
    () => props.message.role === "assistant" && typeof (props.message as AssistantMessage).time.completed !== "number",
  )
  const text = () => readPartText(data.store.part_text_accum_delta, part())
  const isLastTextPart = createMemo(() => {
    const last = (data.store.part?.[props.message.id] ?? [])
      .filter((item): item is TextPart => item?.type === "text" && !!item.text?.trim())
      .at(-1)
    return last?.id === part().id
  })
  const showCopy = createMemo(() => {
    if (props.message.role !== "assistant") return isLastTextPart()
    if (props.showAssistantCopyPartID === null) return false
    if (typeof props.showAssistantCopyPartID === "string") return props.showAssistantCopyPartID === part().id
    return isLastTextPart()
  })
  const [copied, setCopied] = createSignal(false)

  /* A note that has work under it is commentary, not the answer: the turn said
     what it was about to do and then did it. Codex draws the same line by
     message phase; here the parts themselves say it — anything still to come
     after this text means this text was a note along the way. Commentary reads
     in grey so the one thing at full contrast is the answer the turn ends on. */
  const commentary = createMemo(() => {
    if (props.message.role !== "assistant") return false
    const parts = data.store.part?.[props.message.id] ?? []
    const index = parts.findIndex((item) => item?.id === part().id)
    if (index < 0) return false
    return parts
      .slice(index + 1)
      .some((item) => item?.type === "tool" || (item?.type === "text" && !!item.text?.trim()))
  })

  const handleCopy = async () => {
    const content = text()
    if (!content) return
    if (await writeClipboard(content)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <Show when={text()}>
      <div
        data-component="text-part"
        data-timeline-part-id={part().id}
        data-commentary={commentary() ? "true" : undefined}
      >
        <div data-slot="text-part-body">
          <PacedMarkdown text={text()} cacheKey={part().id} streaming={streaming()} />
        </div>
        <Show when={showCopy()}>
          <div data-slot="text-part-copy-wrapper" data-interrupted={interrupted() ? "" : undefined}>
            <MessageActionButton
              icon={copied() ? "check" : "copy"}
              label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copyResponse")}
              useV2={props.useV2Actions}
              onMouseDown={(event) => event.preventDefault()}
              onClick={handleCopy}
              aria-label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copyResponse")}
            />
            <Show when={meta()}>
              <span data-slot="text-part-meta" class="text-12-regular text-text-weak cursor-default">
                {meta()}
              </span>
            </Show>
          </div>
        </Show>
      </div>
    </Show>
  )
}

/* A thought arrives with its own title on the first line — an ATX heading, a setext
   underline, or a lone bold line. That line used to be lifted out of the body to
   label a collapsed block. The block does not collapse any more, and the lifted
   line had no second home, so a thought that opened with a title was rendered
   without it. The passage is shown whole; its own headings and bold lines are what
   give it structure, and the CSS sizes them to the prose. */
function reasoningBody(input: string) {
  return input.replace(/\r\n?/g, "\n")
}

PART_MAPPING["reasoning"] = function ReasoningPartDisplay(props) {
  const data = useData()
  const part = () => props.part as ReasoningPart
  const streaming = createMemo(
    () => props.message.role === "assistant" && typeof (props.message as AssistantMessage).time.completed !== "number",
  )
  const text = () => readPartText(data.store.part_text_accum_delta, part())
  const body = createMemo(() => reasoningBody(text()))

  return (
    <Show when={text()}>
      <div data-component="reasoning-part" data-timeline-part-id={part().id}>
        <PacedMarkdown text={body()} cacheKey={part().id} streaming={streaming()} />
      </div>
    </Show>
  )
}

ToolRegistry.register({
  name: "read",
  render(props) {
    const data = useData()
    const i18n = useI18n()
    const loaded = createMemo(() => {
      if (props.status !== "completed") return []
      const value = props.metadata.loaded
      if (!value || !Array.isArray(value)) return []
      return value.filter((p): p is string => typeof p === "string")
    })
    return (
      <>
        <BasicTool
          {...props}
          icon="glasses"
          trigger={{
            title: i18n.t("ui.tool.read"),
            subtitle: props.input.filePath
              ? readSubtitle(getFilename(props.input.filePath), [readRange(props.input, props.metadata, i18n)])
              : "",
            args: [],
          }}
        />
      </>
    )
  },
})

ToolRegistry.register({
  name: "list",
  render(props) {
    const i18n = useI18n()
    return (
      <BasicTool
        {...props}
        icon="bullet-list"
        trigger={{ title: i18n.t("ui.tool.list"), subtitle: getDirectory(props.input.path || "/") }}
      >
        <Show when={props.output}>
          <div
            data-component="tool-output"
            data-scrollable
            tabIndex={0}
            role="region"
            aria-label={i18n.t("ui.scrollView.ariaLabel")}
          >
            <Markdown text={props.output!} />
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "glob",
  render(props) {
    const i18n = useI18n()
    return (
      <BasicTool
        {...props}
        icon="magnifying-glass-menu"
        trigger={{
          title: i18n.t("ui.tool.search"),
          subtitle: searchSubtitle(props.input.pattern, props.input.path, i18n),
          args: [],
        }}
      >
        <Show when={props.output}>
          <div
            data-component="tool-output"
            data-scrollable
            tabIndex={0}
            role="region"
            aria-label={i18n.t("ui.scrollView.ariaLabel")}
          >
            <Markdown text={props.output!} />
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "grep",
  render(props) {
    const i18n = useI18n()
    const args: string[] = []
    const filter = props.input.include ?? props.input.glob
    if (filter) args.push("include=" + filter)
    if (props.input.type) args.push("type=" + props.input.type)
    if (props.input.output_mode && props.input.output_mode !== "content") args.push(props.input.output_mode)
    return (
      <BasicTool
        {...props}
        icon="magnifying-glass-menu"
        trigger={{
          title: i18n.t("ui.tool.search"),
          subtitle: searchSubtitle(props.input.pattern, props.input.path, i18n),
          args,
        }}
      >
        <Show when={props.output}>
          <div
            data-component="tool-output"
            data-scrollable
            tabIndex={0}
            role="region"
            aria-label={i18n.t("ui.scrollView.ariaLabel")}
          >
            <Markdown text={props.output!} />
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "webfetch",
  render(props) {
    const i18n = useI18n()
    const pending = createMemo(() => props.status === "pending" || props.status === "running")
    const url = createMemo(() => {
      const value = props.input.url
      if (typeof value !== "string") return ""
      return value
    })
    return (
      <BasicTool
        {...props}
        hideDetails
        icon="window-cursor"
        trigger={
          <div data-slot="basic-tool-tool-info-structured">
            <div data-slot="basic-tool-tool-info-main">
              <span data-slot="basic-tool-tool-title">
                <TextShimmer text={i18n.t("ui.tool.webfetch")} active={pending()} />
              </span>
              <Show when={!pending() && url()}>
                <a
                  data-slot="basic-tool-tool-subtitle"
                  class="clickable subagent-link inline-flex items-center gap-1.5 max-w-full"
                  href={url()}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => event.stopPropagation()}
                >
                  <WebGlobeIcon size={14} class="shrink-0" />
                  <span class="truncate">{url()}</span>
                </a>
              </Show>
            </div>
            <Show when={!pending() && url()}>
              <div data-component="tool-action">
                <Icon name="square-arrow-top-right" size="small" />
              </div>
            </Show>
          </div>
        }
      />
    )
  },
})

ToolRegistry.register({
  name: "websearch",
  render(props) {
    const i18n = useI18n()
    const query = createMemo(() => {
      const value = props.input.query
      if (typeof value !== "string") return ""
      return value
    })
    const title = createMemo(() => webSearchProviderLabel(props.metadata.provider, i18n))

    return (
      <BasicTool
        {...props}
        icon="window-cursor"
        trigger={{
          title: title(),
          subtitle: query(),
          subtitleClass: "exa-tool-query",
        }}
      >
        <ExaOutput output={props.output} />
      </BasicTool>
    )
  },
})

function SubagentTaskIcon(props: { color?: string; size?: number }) {
  const id1 = createUniqueId()
  const id2 = createUniqueId()
  const color = () => props.color ?? "#ffffff"
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={props.size ?? 24}
      height={props.size ?? 24}
      viewBox="0 0 24 24"
      fill="none"
      style={{ display: "block" }}
    >
      <defs>
        <linearGradient id={id1} x1="4.744" x2="19.256" y1="5.238" y2="19.75" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color={color()} stop-opacity=".6" />
          <stop offset="1" stop-color={color()} stop-opacity=".3" />
        </linearGradient>
        <linearGradient id={id2} x1="4.744" x2="19.256" y1="5.238" y2="19.75" gradientUnits="userSpaceOnUse">
          <stop offset="0" stop-color={color()} stop-opacity=".6" />
          <stop offset=".493" stop-color={color()} stop-opacity="0" />
          <stop offset=".997" stop-color={color()} stop-opacity=".3" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${id1})`}
        d="M21.643,13.715l0.949-1.068c0.811-0.913,0.271-2.362-0.94-2.521l-1.354-0.178l0.097-1.661 c0.045-0.775-0.782-1.294-1.46-0.917L16,9l1.203-5.213c0.143-0.62-0.381-1.19-1.011-1.1L14,3l-1.193-1.586 C12.605,1.145,12.303,1.011,12,1.011s-0.605,0.134-0.807,0.403L10,3L7.808,2.687c-0.63-0.09-1.154,0.48-1.011,1.1L8,9L5.064,7.369 c-0.678-0.377-1.505,0.143-1.46,0.917l0.097,1.661l-1.354,0.178c-1.211,0.159-1.751,1.608-0.94,2.521l0.949,1.068l-1.009,1.514 C0.95,15.825,1.3,16.633,2.007,16.751L6.5,17.5l-0.701,0.876C5.276,19.03,5.742,20,6.58,20H11v3c0,0.552,0.448,1,1,1s1-0.448,1-1 v-3h4.42c0.838,0,1.304-0.97,0.781-1.624L17.5,17.5l4.493-0.749c0.707-0.118,1.057-0.926,0.659-1.522L21.643,13.715z"
      />
      <path
        fill={`url(#${id2})`}
        d="M12,1.511 c0.162,0,0.31,0.074,0.408,0.204L13.6,3.301l0.178,0.236l0.293-0.042l2.192-0.313c0.02-0.003,0.041-0.004,0.061-0.004 c0.122,0,0.237,0.056,0.315,0.154c0.045,0.057,0.116,0.177,0.077,0.343l-1.203,5.213L15.26,9.983l0.983-0.546l2.936-1.631 c0.075-0.042,0.154-0.063,0.234-0.063c0.133,0,0.263,0.057,0.356,0.156c0.064,0.068,0.138,0.185,0.128,0.358L19.8,9.919 l-0.027,0.464l0.461,0.061l1.354,0.178c0.382,0.05,0.69,0.296,0.825,0.657c0.135,0.361,0.062,0.748-0.194,1.036l-0.949,1.068 l-0.256,0.288l0.214,0.321l1.009,1.514c0.094,0.14,0.109,0.31,0.042,0.465c-0.067,0.155-0.201,0.26-0.367,0.287l-4.493,0.749 l-0.841,0.14l0.532,0.665l0.701,0.876c0.123,0.154,0.145,0.351,0.06,0.529c-0.085,0.177-0.254,0.283-0.45,0.283H13h-0.5V20v3 c0,0.276-0.224,0.5-0.5,0.5s-0.5-0.224-0.5-0.5v-3v-0.5H11H6.58c-0.197,0-0.365-0.106-0.45-0.283 c-0.085-0.177-0.063-0.375,0.06-0.529l0.701-0.876l0.532-0.665l-0.841-0.14l-4.493-0.749c-0.166-0.028-0.3-0.132-0.367-0.287 c-0.067-0.155-0.052-0.324,0.042-0.465l1.009-1.514l0.214-0.321l-0.256-0.288l-0.949-1.068c-0.256-0.288-0.328-0.675-0.194-1.036 c0.135-0.361,0.443-0.606,0.825-0.657l1.354-0.178l0.461-0.061L4.2,9.919L4.103,8.258C4.093,8.085,4.167,7.967,4.231,7.9 c0.094-0.099,0.224-0.156,0.356-0.156c0.081,0,0.159,0.021,0.234,0.063l2.936,1.631L8.74,9.983L8.487,8.888L7.284,3.675 C7.246,3.509,7.316,3.388,7.361,3.331c0.078-0.098,0.193-0.154,0.315-0.154c0.02,0,0.04,0.001,0.061,0.004l2.192,0.313 l0.293,0.042L10.4,3.301l1.193-1.586C11.69,1.585,11.838,1.511,12,1.511 M12,1.011c-0.303,0-0.605,0.134-0.807,0.403L10,3 L7.808,2.687C7.763,2.68,7.719,2.677,7.676,2.677c-0.569,0-1.012,0.533-0.879,1.11L8,9L5.064,7.369 C4.909,7.283,4.746,7.244,4.588,7.244c-0.534,0-1.018,0.446-0.983,1.043l0.097,1.661l-1.354,0.178 c-1.211,0.159-1.751,1.608-0.94,2.521l0.949,1.068l-1.009,1.514C0.95,15.825,1.3,16.633,2.007,16.751L6.5,17.5l-0.701,0.876 C5.276,19.03,5.742,20,6.58,20H11v3c0,0.552,0.448,1,1,1s1-0.448,1-1v-3h4.42c0.838,0,1.304-0.97,0.781-1.624L17.5,17.5 l4.493-0.749c0.707-0.118,1.057-0.926,0.659-1.522l-1.009-1.514l0.949-1.068c0.811-0.913,0.271-2.362-0.94-2.521l-1.354-0.178 l0.097-1.661c0.035-0.597-0.449-1.043-0.983-1.043c-0.159,0-0.322,0.039-0.477,0.126L16,9l1.203-5.213 c0.133-0.576-0.31-1.11-0.879-1.11c-0.043,0-0.087,0.003-0.131,0.009L14,3l-1.193-1.586C12.605,1.145,12.303,1.011,12,1.011 L12,1.011z"
      />
    </svg>
  )
}

ToolRegistry.register({
  name: "task",
  render(props) {
    const data = useData()
    const i18n = useI18n()
    const childSessionId = createMemo(() => {
      const value = props.metadata.sessionId
      if (typeof value === "string" && value) return value
      return taskSession(props.input, data.sessionID, data.store.session, data.store.agent)
    })
    const agent = createMemo(() => taskAgent(props.input.subagent_type, data.store.agent))
    const title = createMemo(() => agent().name ?? i18n.t("ui.tool.agent.default"))
    const tone = createMemo(() => agent().color)
    const v2Tone = createMemo(() => agent().v2Color)
    const subtitle = createMemo(() => {
      const value =
        typeof props.input.description === "string" && props.input.description
          ? props.input.description
          : childSessionId()
      if (!value) return value
      if (props.metadata.background === true) return `${value} (background)`
      return value
    })
    const running = createMemo(() => props.status === "pending" || props.status === "running")

    const href = createMemo(() => sessionLink(childSessionId(), data.sessionHref))
    const clickable = createMemo(() => !!(childSessionId() && (data.navigateToSession || href())))

    const open = () => {
      const id = childSessionId()
      if (!id) return
      if (data.openChildSession) {
        data.openChildSession(id)
      } else {
        data.navigateToSession?.(id)
      }
    }

    const navigate = (event: MouseEvent) => {
      if (!data.navigateToSession && !data.openChildSession) return
      if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      event.preventDefault()
      open()
    }
    const navigateKey = (event: KeyboardEvent) => {
      if (!clickable() || href()) return
      if (event.key !== "Enter" && event.key !== " ") return
      event.preventDefault()
      open()
    }

    const trigger = () => (
      <div
        data-component="task-tool-card"
        style={{
          "--task-agent-color": v2Tone(),
          "--task-agent-legacy-color": tone(),
        }}
      >
        <div data-component="task-tool-surface">
          <div data-slot="basic-tool-tool-info-structured">
            <div data-slot="basic-tool-tool-info-main">
              <Show
                when={running()}
                fallback={
                  <span data-component="task-tool-icon">
                    <SubagentTaskIcon color="#ffffff" size={24} />
                  </span>
                }
              >
                <span data-component="task-tool-spinner">
                  <SubagentTaskIcon color={v2Tone() ?? tone() ?? "#d97757"} size={24} />
                </span>
              </Show>
              <span data-component="task-tool-title">{title()}</span>
              <Show when={subtitle()}>
                <span data-slot="basic-tool-tool-subtitle">{subtitle()}</span>
              </Show>
            </div>
          </div>
        </div>
        <Show when={clickable()}>
          <div data-component="task-tool-action">
            <Icon name="square-arrow-top-right" size="small" />
          </div>
        </Show>
      </div>
    )

    return (
      <BasicTool
        icon="subagent"
        status={props.status}
        trigger={trigger()}
        hideDetails
        triggerAsLink
        triggerHref={href()}
        clickable={clickable()}
        onTriggerClick={navigate}
        onTriggerKeyDown={navigateKey}
      />
    )
  },
})

ToolRegistry.register({
  name: "shell",
  render(props) {
    const i18n = useI18n()
    const pending = () => props.status === "pending" || props.status === "running"
    const sawPending = pending()
    // `input.command` is the model's raw text, so it is redacted here rather than
    // upstream: the server only redacts the copies it owns.
    const command = createMemo(() => redact(props.input.command ?? props.metadata.command ?? ""))
    // What the command printed, ANSI stripped and trailing blank lines trimmed so the
    // block ends on its last line of output instead of on empty rows.
    const output = createMemo(() =>
      stripAnsi(props.output || props.metadata.output || "")
        .replace(/\r\n?/g, "\n")
        .replace(/\n+$/, ""),
    )
    // Copy takes the whole transcript the way a terminal would hand it over: the
    // command on its prompt line, a blank line, then the output.
    const text = createMemo(() => `$ ${command()}${output() ? "\n\n" + output() : ""}`)
    const [copied, setCopied] = createSignal(false)

    const handleCopy = async () => {
      const content = text()
      if (!content) return
      if (await writeClipboard(content)) {
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }
    }

    return (
      <BasicTool
        {...props}
        icon="console"
        allowOpenWhilePending
        trigger={(open) => (
          <div data-slot="basic-tool-tool-info-structured">
            <div data-slot="basic-tool-tool-info-main">
              <span data-slot="basic-tool-tool-title">
                <TextShimmer text={i18n.t("ui.tool.shell")} active={pending()} />
              </span>
              <Show when={!open() && props.input.command}>
                <ShellSubmessage text={props.input.command} animate={sawPending} animateKey={props.partID} />
              </Show>
            </div>
          </div>
        )}
      >
        <div data-component="bash-output" dir="ltr">
          <div data-slot="bash-copy">
            <TooltipV2 value={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copy")} placement="top">
              <IconButtonV2
                icon={<IconV2 name={copied() ? "check" : "outline-copy"} size="small" />}
                size="normal"
                variant="ghost-muted"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleCopy}
                aria-label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copy")}
              />
            </TooltipV2>
          </div>
          <Show when={command()}>
            <div data-slot="bash-command">
              <span data-slot="bash-prompt" aria-hidden="true">
                $
              </span>
              <ShellCode code={command()} />
            </div>
          </Show>
          <Show when={output()}>
            <TerminalOutput partID={props.partID} running={pending()} text={output()} />
          </Show>
          <Show when={!output() && !pending()}>
            <div data-slot="bash-empty">{i18n.t("ui.tool.shell.noOutput")}</div>
          </Show>
        </div>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "edit",
  render(props) {
    const i18n = useI18n()
    const fileComponent = useFileComponent()
    const diagnostics = createMemo(() => getDiagnostics(props.metadata.diagnostics, props.input.filePath))
    const path = createMemo(() => props.metadata?.filediff?.file || props.input.filePath || "")
    const pending = () => props.status === "pending" || props.status === "running"
    const diffSource = createMemo(
      () => {
        const filediff = props.metadata?.filediff
        if (!filediff) return
        return {
          file: filediff.file || props.input.filePath || "",
          patch: typeof filediff.patch === "string" ? filediff.patch : undefined,
          before: typeof filediff.before === "string" ? filediff.before : undefined,
          after: typeof filediff.after === "string" ? filediff.after : undefined,
        }
      },
      undefined,
      {
        equals: (a, b) =>
          a?.file === b?.file && a?.patch === b?.patch && a?.before === b?.before && a?.after === b?.after,
      },
    )

    const fileCompProps = createMemo(() => {
      try {
        const source = diffSource()
        if (source) {
          const fileDiff = resolveFileDiff(source)
          if (fileDiff) return { fileDiff, hunkSeparators: fileDiff.isPartial ? "simple" : "line-info-basic" }
        }
      } catch {}

      return {
        before: {
          name: props.metadata?.filediff?.file || props.input.filePath,
          contents: props.metadata?.filediff?.before || props.input.oldString || "",
        },
        after: {
          name: props.metadata?.filediff?.file || props.input.filePath,
          contents: props.metadata?.filediff?.after || props.input.newString || "",
        },
      }
    })

    return (
      <div data-component="edit-tool">
        {/* The row is a disclosure, not a link to somewhere else: clicking it opens the
            diff underneath, in the card the row belongs to. The body is deferred so a
            timeline full of edits does not mount every diff it scrolls past. */}
        <BasicTool
          {...props}
          icon="code-lines"
          defer={props.deferContent !== false}
          trigger={
            <ToolFileTrigger
              verb={i18n.t("ui.messagePart.title.edit")}
              path={path()}
              pending={pending()}
              actions={
                <Show when={props.metadata.filediff}>
                  <DiffChanges changes={props.metadata.filediff!} />
                </Show>
              }
            />
          }
        >
          <Show when={path()}>
            <div data-component="edit-content">
              <Dynamic
                component={fileComponent}
                mode="diff"
                virtualize={props.virtualizeDiff}
                onRendered={props.onContentRendered}
                {...fileCompProps()}
              />
            </div>
          </Show>
          <DiagnosticsDisplay diagnostics={diagnostics()} />
        </BasicTool>
      </div>
    )
  },
})

ToolRegistry.register({
  name: "write",
  render(props) {
    const i18n = useI18n()
    const fileComponent = useFileComponent()
    const path = createMemo(() => props.metadata?.filediff?.file || props.input.filePath || props.input.path || "")
    const diagnostics = createMemo(() => getDiagnostics(props.metadata.diagnostics, path()))
    const pending = () => props.status === "pending" || props.status === "running"
    const content = createMemo(() => props.metadata?.filediff?.after ?? props.input.content ?? "")

    const diffSource = createMemo(
      () => {
        const filediff = props.metadata?.filediff
        if (filediff) {
          return {
            file: filediff.file || path(),
            patch: typeof filediff.patch === "string" ? filediff.patch : undefined,
            before: typeof filediff.before === "string" ? filediff.before : "",
            after: typeof filediff.after === "string" ? filediff.after : content(),
          }
        }
        if (path() && (content() || props.input.content !== undefined)) {
          return {
            file: path(),
            before: "",
            after: content(),
          }
        }
      },
      undefined,
      {
        equals: (a, b) =>
          a?.file === b?.file && a?.patch === b?.patch && a?.before === b?.before && a?.after === b?.after,
      },
    )

    const fileCompProps = createMemo(() => {
      try {
        const source = diffSource()
        if (source) {
          const fileDiff = resolveFileDiff(source)
          if (fileDiff) return { fileDiff, hunkSeparators: fileDiff.isPartial ? "simple" : "line-info-basic" }
        }
      } catch {}

      return {
        before: {
          name: path(),
          contents: props.metadata?.filediff?.before || "",
        },
        after: {
          name: path(),
          contents: content(),
          cacheKey: checksum(content()),
        },
      }
    })

    const additions = createMemo(() => {
      if (typeof props.metadata?.filediff?.additions === "number") return props.metadata.filediff.additions
      const c = content()
      if (!c) return 0
      return c.split("\n").length
    })

    const deletions = createMemo(() => {
      if (typeof props.metadata?.filediff?.deletions === "number") return props.metadata.filediff.deletions
      return 0
    })

    return (
      <div data-component="write-tool">
        <BasicTool
          {...props}
          icon="code-lines"
          defer={props.deferContent !== false}
          trigger={
            <ToolFileTrigger
              verb={i18n.t("ui.messagePart.title.write")}
              path={path()}
              pending={pending()}
              actions={
                <Show when={additions() > 0 || deletions() > 0}>
                  <DiffChanges changes={{ additions: additions(), deletions: deletions() }} />
                </Show>
              }
            />
          }
        >
          <Show when={path() && (content() || props.input.content !== undefined)}>
            <div data-component="write-content">
              <Dynamic
                component={fileComponent}
                mode="diff"
                virtualize={props.virtualizeDiff}
                overflow="scroll"
                onRendered={props.onContentRendered}
                {...fileCompProps()}
              />
            </div>
          </Show>
          <DiagnosticsDisplay diagnostics={diagnostics()} />
        </BasicTool>
      </div>
    )
  },
})

ToolRegistry.register({
  name: "patch",
  render(props) {
    const i18n = useI18n()
    const fileComponent = useFileComponent()
    const files = createMemo(() => patchFiles(props.metadata.files))
    const pending = createMemo(() => props.status === "pending" || props.status === "running")
    const single = createMemo(() => {
      const list = files()
      if (list.length !== 1) return
      return list[0]
    })
    const [expanded, setExpanded] = createSignal<string[]>([])
    let seeded = false

    createEffect(() => {
      const list = files()
      if (list.length === 0) return
      if (seeded) return
      seeded = true
      setExpanded(list.filter((f) => f.type !== "delete").map((f) => f.filePath))
    })

    const subtitle = createMemo(() => {
      const count = files().length
      if (count === 0) return ""
      return `${count} ${i18n.t(count > 1 ? "ui.common.file.other" : "ui.common.file.one")}`
    })

    return (
      <Show
        when={single()}
        fallback={
          <div data-component="apply-patch-tool">
            <BasicTool
              {...props}
              icon="code-lines"
              defer={props.deferContent !== false}
              trigger={{
                title: i18n.t("ui.tool.patch"),
                subtitle: subtitle(),
              }}
            >
              <Show when={files().length > 0}>
                <Accordion
                  multiple
                  data-scope="apply-patch"
                  value={expanded()}
                  onChange={(value) => setExpanded(Array.isArray(value) ? value : value ? [value] : [])}
                >
                  <For each={files()}>
                    {(file) => {
                      const active = createMemo(() => expanded().includes(file.filePath))
                      const [visible, setVisible] = createSignal(false)

                      createEffect(() => {
                        if (!active()) {
                          setVisible(false)
                          return
                        }

                        requestAnimationFrame(() => {
                          if (!active()) return
                          setVisible(true)
                        })
                      })

                      return (
                        <Accordion.Item value={file.filePath} data-type={file.type}>
                          <StickyAccordionHeader>
                            <Accordion.Trigger>
                              <div data-slot="apply-patch-trigger-content">
                                <div data-slot="apply-patch-file-info">
                                  <FileIcon node={{ path: file.relativePath, type: "file" }} />
                                  <div data-slot="apply-patch-file-name-container">
                                    <Show when={file.relativePath.includes("/")}>
                                      <span data-slot="apply-patch-directory">{`\u202A${getDirectory(file.relativePath)}\u202C`}</span>
                                    </Show>
                                    <span data-slot="apply-patch-filename">{getFilename(file.relativePath)}</span>
                                  </div>
                                </div>
                                <div data-slot="apply-patch-trigger-actions">
                                  <Switch>
                                    <Match when={file.type === "add"}>
                                      <span data-slot="apply-patch-change" data-type="added">
                                        {i18n.t("ui.patch.action.created")}
                                      </span>
                                    </Match>
                                    <Match when={file.type === "delete"}>
                                      <span data-slot="apply-patch-change" data-type="removed">
                                        {i18n.t("ui.patch.action.deleted")}
                                      </span>
                                    </Match>
                                    <Match when={file.type === "move"}>
                                      <span data-slot="apply-patch-change" data-type="modified">
                                        {i18n.t("ui.patch.action.moved")}
                                      </span>
                                    </Match>
                                    <Match when={true}>
                                      <DiffChanges changes={{ additions: file.additions, deletions: file.deletions }} />
                                    </Match>
                                  </Switch>
                                  <Icon name="chevron-grabber-vertical" size="small" />
                                </div>
                              </div>
                            </Accordion.Trigger>
                          </StickyAccordionHeader>
                          <Accordion.Content>
                            <Show when={props.deferContent === false || visible()}>
                              <div data-component="apply-patch-file-diff">
                                <Dynamic
                                  component={fileComponent}
                                  mode="diff"
                                  virtualize={props.virtualizeDiff}
                                  fileDiff={file.view.fileDiff}
                                  hunkSeparators={file.view.fileDiff.isPartial ? "simple" : "line-info-basic"}
                                  onRendered={props.onContentRendered}
                                />
                              </div>
                            </Show>
                          </Accordion.Content>
                        </Accordion.Item>
                      )
                    }}
                  </For>
                </Accordion>
              </Show>
            </BasicTool>
          </div>
        }
      >
        <div data-component="apply-patch-tool">
          <BasicTool
            {...props}
            icon="code-lines"
            defer={props.deferContent !== false}
            trigger={
              <ToolFileTrigger
                verb={i18n.t(patchVerbKey(single()!.type))}
                path={single()!.relativePath}
                pending={pending()}
                actions={<DiffChanges changes={{ additions: single()!.additions, deletions: single()!.deletions }} />}
              />
            }
          >
            <div data-component="apply-patch-file-diff">
              <Dynamic
                component={fileComponent}
                mode="diff"
                virtualize={props.virtualizeDiff}
                fileDiff={single()!.view.fileDiff}
                onRendered={props.onContentRendered}
              />
            </div>
          </BasicTool>
        </div>
      </Show>
    )
  },
})

ToolRegistry.register({
  name: "todowrite",
  render(props) {
    const i18n = useI18n()
    const todos = createMemo(() => {
      const meta = props.metadata?.todos
      if (Array.isArray(meta)) return meta

      const input = props.input.todos
      if (Array.isArray(input)) return input

      return []
    })

    const subtitle = createMemo(() => {
      const list = todos()
      if (list.length === 0) return ""
      return `${list.filter((t: Todo) => t.status === "completed").length}/${list.length}`
    })

    return (
      <BasicTool
        {...props}
        defaultOpen
        icon="checklist"
        trigger={{
          title: i18n.t("ui.tool.todos"),
          subtitle: subtitle(),
        }}
      >
        <Show when={todos().length}>
          <div data-component="todos">
            <For each={todos()}>
              {(todo: Todo) => (
                <Checkbox readOnly checked={todo.status === "completed"}>
                  <span
                    data-slot="message-part-todo-content"
                    data-completed={todo.status === "completed" ? "completed" : undefined}
                  >
                    {todo.content}
                  </span>
                </Checkbox>
              )}
            </For>
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "question",
  render(props) {
    const i18n = useI18n()
    const questions = createMemo(() => (props.input.questions ?? []) as QuestionInfo[])
    const answers = createMemo(() => (props.metadata.answers ?? []) as QuestionAnswer[])
    const completed = createMemo(() => answers().length > 0)

    const subtitle = createMemo(() => {
      const count = questions().length
      if (count === 0) return ""
      if (completed()) return i18n.t("ui.question.subtitle.answered", { count })
      return `${count} ${i18n.t(count > 1 ? "ui.common.question.other" : "ui.common.question.one")}`
    })

    return (
      <BasicTool
        {...props}
        defaultOpen={completed()}
        icon="bubble-5"
        trigger={{
          title: i18n.t("ui.tool.questions"),
          subtitle: subtitle(),
        }}
      >
        <Show when={completed()}>
          <div data-component="question-answers">
            <For each={questions()}>
              {(q, i) => {
                const answer = () => answers()[i()] ?? []
                return (
                  <div data-slot="question-answer-item">
                    <div data-slot="question-text">{q.question}</div>
                    <div data-slot="answer-text">{answer().join(", ") || i18n.t("ui.question.answer.none")}</div>
                  </div>
                )
              }}
            </For>
          </div>
        </Show>
      </BasicTool>
    )
  },
})

ToolRegistry.register({
  name: "skill",
  render(props) {
    const i18n = useI18n()
    const title = createMemo(() => props.input.name || i18n.t("ui.tool.skill"))
    const running = createMemo(() => props.status === "pending" || props.status === "running")

    const titleContent = () => <TextShimmer text={title()} active={running()} />

    const trigger = () => (
      <div data-slot="basic-tool-tool-info-structured">
        <div data-slot="basic-tool-tool-info-main">
          <span data-slot="basic-tool-tool-title" class="capitalize agent-title">
            {titleContent()}
          </span>
        </div>
      </div>
    )

    return <BasicTool icon="brain" status={props.status} trigger={trigger()} hideDetails />
  },
})

/* The row already carries the percentage and the headroom, so the body is only worth
   opening when the model asked for a breakdown — the ranked list of what the transcript
   is actually spending the window on. */
ToolRegistry.register({
  name: "context_remaining",
  render(props) {
    const i18n = useI18n()
    const pending = () => props.status === "pending" || props.status === "running"
    const breakdown = createMemo(() => {
      const rows = props.metadata.breakdown
      return Array.isArray(rows) && rows.length > 0
    })
    const text = createMemo(() => toolText(props.output))
    const body = () => {
      if (!text() || pending()) return undefined
      return <ToolOutput text={text()} />
    }

    return (
      <BasicTool
        {...props}
        icon="gauge"
        trigger={{
          title: i18n.t("ui.tool.context"),
          subtitle: contextSubtitle(props.metadata, i18n),
          args: breakdown() ? [i18n.t("ui.tool.context.breakdown")] : [],
        }}
        children={body()}
      />
    )
  },
})

/* A wait has nothing to show, only something to say, and the trigger says it. */
ToolRegistry.register({
  name: "sleep",
  render(props) {
    const i18n = useI18n()
    return (
      <BasicTool
        {...props}
        icon="clock"
        hideDetails
        trigger={{
          title: i18n.t("ui.tool.sleep"),
          subtitle: sleepSubtitle(props.input, props.metadata, i18n),
        }}
      />
    )
  },
})

/* The clock is in the trigger, so the body is only the readings the row had no space
   for — the other zones and the ISO stamp — and it stays shut until someone wants them. */
ToolRegistry.register({
  name: "current_time",
  render(props) {
    const i18n = useI18n()
    const pending = () => props.status === "pending" || props.status === "running"
    const elapsed = createMemo(() => formatElapsed(props.metadata.elapsed))
    const text = createMemo(() => toolText(props.output))
    const body = () => {
      if (!text() || pending()) return undefined
      return <ToolOutput text={text()} />
    }

    return (
      <BasicTool
        {...props}
        icon="clock"
        trigger={{
          title: i18n.t("ui.tool.currentTime"),
          subtitle: currentTimeSubtitle(props.metadata),
          args: elapsed() ? [i18n.t("ui.tool.currentTime.elapsed", { duration: elapsed()! })] : [],
        }}
        children={body()}
      />
    )
  },
})

/* The schemas a search pulled in are for the model, not the reader, so the body lists
   the tool names it woke rather than reprinting their JSON. */
ToolRegistry.register({
  name: "tool_search",
  render(props) {
    const i18n = useI18n()
    const pending = () => props.status === "pending" || props.status === "running"
    const matched = createMemo(() => {
      const value = props.metadata.matched
      if (!Array.isArray(value)) return []
      return value.filter((name): name is string => typeof name === "string")
    })
    const count = createMemo(() => {
      if (pending()) return undefined
      const total = props.metadata.total
      if (matched().length === 0) return i18n.t("ui.tool.toolSearch.none")
      if (typeof total !== "number") return undefined
      return i18n.t("ui.tool.toolSearch.matched", { count: matched().length, total })
    })
    const body = () => {
      if (matched().length === 0) return undefined
      return <ToolOutput text={matched().join("\n")} />
    }

    return (
      <BasicTool
        {...props}
        icon="mcp"
        trigger={{
          title: i18n.t("ui.tool.toolSearch"),
          subtitle: typeof props.input.query === "string" ? props.input.query : undefined,
          args: count() ? [count()!] : [],
        }}
        children={body()}
      />
    )
  },
})

/* A notebook cell edit is a file edit — nbformat JSON on disk, one cell's source in
   practice — so it gets the same diff card `edit` gets, opened onto the patch the tool
   already computed rather than onto the notebook's raw JSON. */
ToolRegistry.register({
  name: "notebook_edit",
  render(props) {
    const i18n = useI18n()
    const fileComponent = useFileComponent()
    const path = createMemo(
      () => props.metadata?.filediff?.file || props.metadata?.filepath || props.input.filePath || "",
    )
    const pending = () => props.status === "pending" || props.status === "running"
    const diffSource = createMemo(
      () => {
        const filediff = props.metadata?.filediff
        const patch = typeof filediff?.patch === "string" ? filediff.patch : props.metadata?.diff
        if (typeof patch !== "string" || !patch) return
        return { file: filediff?.file || path(), patch }
      },
      undefined,
      { equals: (a, b) => a?.file === b?.file && a?.patch === b?.patch },
    )
    const fileCompProps = createMemo(() => {
      try {
        const source = diffSource()
        if (source) {
          const fileDiff = resolveFileDiff(source)
          if (fileDiff) return { fileDiff, hunkSeparators: fileDiff.isPartial ? "simple" : "line-info-basic" }
        }
      } catch {}
      return undefined
    })

    return (
      <div data-component="edit-tool">
        <BasicTool
          {...props}
          icon="code-lines"
          defer={props.deferContent !== false}
          trigger={
            <ToolFileTrigger
              verb={i18n.t("ui.tool.notebook")}
              path={path()}
              pending={pending()}
              actions={
                <Show when={props.metadata.filediff}>
                  <DiffChanges changes={props.metadata.filediff!} />
                </Show>
              }
            />
          }
        >
          <Show when={fileCompProps()}>
            {(compProps) => (
              <div data-component="edit-content">
                <Dynamic
                  component={fileComponent}
                  mode="diff"
                  virtualize={props.virtualizeDiff}
                  onRendered={props.onContentRendered}
                  {...compProps()}
                />
              </div>
            )}
          </Show>
        </BasicTool>
      </div>
    )
  },
})

/* One long-lived shell, not one command: the card reads like the terminal it is, and the
   row says whether the session is still holding the prompt so a reader knows the output
   is a snapshot rather than the end of it. */
ToolRegistry.register({
  name: "unified_exec",
  render(props) {
    const i18n = useI18n()
    const pending = () => props.status === "pending" || props.status === "running"
    const sawPending = pending()
    const command = createMemo(() => redact(props.metadata.command ?? props.input.command ?? ""))
    const output = createMemo(() => toolText(props.output, props.metadata.output))
    const state = createMemo(() => {
      if (pending()) return undefined
      if (props.metadata.running === true) return i18n.t("ui.tool.unifiedExec.open")
      const exit = props.metadata.exit
      if (typeof exit === "number") return i18n.t("ui.tool.unifiedExec.exited", { code: exit })
      const signal = props.metadata.signal
      if (typeof signal === "string" && signal) return signal
      return undefined
    })
    const session = createMemo(() => {
      const id = props.metadata.sessionID ?? props.input.sessionID
      if (typeof id !== "string" || !id) return undefined
      return i18n.t("ui.tool.unifiedExec.session", { id })
    })
    const text = createMemo(() => (command() ? `$ ${command()}` : "") + (output() ? `\n\n${output()}` : ""))
    const [copied, setCopied] = createSignal(false)

    const handleCopy = async () => {
      const content = text()
      if (!content) return
      if (await writeClipboard(content)) {
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }
    }

    return (
      <BasicTool
        {...props}
        icon="terminal"
        allowOpenWhilePending
        trigger={(open) => (
          <div data-slot="basic-tool-tool-info-structured">
            <div data-slot="basic-tool-tool-info-main">
              <span data-slot="basic-tool-tool-title">
                <TextShimmer text={i18n.t("ui.tool.unifiedExec")} active={pending()} />
              </span>
              <Show when={!open() && command()}>
                <ShellSubmessage text={command()} animate={sawPending} animateKey={props.partID} />
              </Show>
              <For each={[session(), state()].filter((value): value is string => !!value)}>
                {(arg) => <span data-slot="basic-tool-tool-arg">{arg}</span>}
              </For>
            </div>
          </div>
        )}
      >
        <div data-component="bash-output" dir="ltr">
          <div data-slot="bash-copy">
            <TooltipV2 value={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copy")} placement="top">
              <IconButtonV2
                icon={<IconV2 name={copied() ? "check" : "outline-copy"} size="small" />}
                size="normal"
                variant="ghost-muted"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleCopy}
                aria-label={copied() ? i18n.t("ui.message.copied") : i18n.t("ui.message.copy")}
              />
            </TooltipV2>
          </div>
          <Show when={command()}>
            <div data-slot="bash-command">
              <span data-slot="bash-prompt" aria-hidden="true">
                $
              </span>
              <ShellCode code={command()} />
            </div>
          </Show>
          {/* What was written to the session's stdin this call, kept apart from the
              command that started it — a session is talked to more than once. */}
          <Show when={typeof props.metadata.input === "string" && props.metadata.input}>
            <div data-slot="bash-command">
              <span data-slot="bash-prompt" aria-hidden="true">
                &gt;
              </span>
              <ShellCode code={props.metadata.input} />
            </div>
          </Show>
          <Show when={output()}>
            <TerminalOutput partID={props.partID} running={pending()} text={output()} />
          </Show>
          <Show when={!output() && !pending()}>
            <div data-slot="bash-empty">{i18n.t("ui.tool.shell.noOutput")}</div>
          </Show>
        </div>
      </BasicTool>
    )
  },
})

/* Symbols and positions, as the server answered them. It is JSON, so it renders as
   JSON rather than through the markdown pipeline that would eat its braces. */
ToolRegistry.register({
  name: "lsp",
  render(props) {
    const i18n = useI18n()
    const pending = () => props.status === "pending" || props.status === "running"
    const text = createMemo(() => toolText(props.output))
    const body = () => {
      if (pending()) return undefined
      return <ToolOutput text={text()} empty={i18n.t("ui.tool.lsp.noResults")} />
    }

    return (
      <BasicTool
        {...props}
        icon="magnifying-glass-menu"
        trigger={{
          title: i18n.t("ui.tool.lsp"),
          subtitle: lspSubtitle(props.input),
        }}
        children={body()}
      />
    )
  },
})

/* Code mode: one script that calls many tools. The script is the argument and the
   returned value is the result, so both belong in the body — and the calls it made are
   listed in between, because that is the part a reader cannot infer from either. */
ToolRegistry.register({
  name: "execute",
  render(props) {
    const i18n = useI18n()
    const pending = () => props.status === "pending" || props.status === "running"
    const calls = createMemo(() => {
      const value = props.metadata.toolCalls
      if (!Array.isArray(value)) return []
      return value.filter((call): call is { tool: string; status?: string } => !!call && typeof call.tool === "string")
    })
    const code = createMemo(() => (typeof props.input.code === "string" ? props.input.code : ""))
    const text = createMemo(() => toolText(props.output))

    return (
      <BasicTool
        {...props}
        icon="code"
        allowOpenWhilePending
        trigger={{
          title: i18n.t("ui.tool.execute"),
          subtitle: executeSubtitle(props.metadata, i18n),
        }}
      >
        <div data-component="bash-output" dir="ltr">
          <Show when={code()}>
            <div data-slot="bash-command">
              <ShellCode code={code()} />
            </div>
          </Show>
        </div>
        <For each={calls()}>
          {(call) => (
            <div data-component="tool-loaded-file">
              <Icon name={call.status === "error" ? "warning" : "enter"} size="small" />
              <span>{call.tool}</span>
            </div>
          )}
        </For>
        <Show when={!pending()}>
          <ToolOutput text={text()} empty={i18n.t("ui.basicTool.noOutput")} />
        </Show>
      </BasicTool>
    )
  },
})

/* A call the model got wrong. It opens by default: the whole point of the row is the
   reason, and a collapsed row would hide it behind a click. */
ToolRegistry.register({
  name: "invalid",
  render(props) {
    const i18n = useI18n()
    const text = createMemo(() => toolText(props.output, props.input.error))
    const tool = createMemo(() => (typeof props.input.tool === "string" && props.input.tool ? props.input.tool : ""))

    return (
      <BasicTool
        {...props}
        icon="warning"
        defaultOpen
        trigger={{
          title: i18n.t("ui.tool.invalid"),
          subtitle: tool() ? i18n.t("ui.tool.invalid.for", { tool: tool() }) : undefined,
        }}
      >
        <ToolOutput text={text()} />
      </BasicTool>
    )
  },
})

/* Leaving plan mode is an event, not a result: the plan is already a file in the
   transcript and the next turn is the build agent's. */
ToolRegistry.register({
  name: "plan_exit",
  render(props) {
    const i18n = useI18n()
    return (
      <BasicTool
        {...props}
        icon="circle-check"
        hideDetails
        trigger={{
          title: i18n.t("ui.tool.plan"),
          subtitle: i18n.t("ui.tool.plan.subtitle"),
        }}
      />
    )
  },
})

/* The rest of the tools answer the same three questions — what ran, what it touched, and
   what it said — and `getToolInfo` already answers the first two for the timeline. Reusing
   that answer here is what keeps the transcript row and the timeline row from drifting
   apart, and leaves the body as the tool's own text. Without a registration these fall
   through to `GenericTool`, which would show them as `Called \`schedule_cron\`` under an
   MCP icon; the point of the factory is that adding the next one is one line. */
function registerPlainTool(name: string, options: { hideDetails?: boolean } = {}) {
  ToolRegistry.register({
    name,
    render(props) {
      const i18n = useI18n()
      const info = createMemo(() => getToolInfo(name, props.input ?? {}, props.metadata))
      const pending = () => props.status === "pending" || props.status === "running"
      const text = createMemo(() => toolText(props.output, props.metadata?.output))
      const body = () => {
        if (!text() || pending()) return undefined
        return <ToolOutput text={text()} empty={i18n.t("ui.basicTool.noOutput")} />
      }

      return (
        <BasicTool
          {...props}
          icon={info().icon}
          hideDetails={options.hideDetails ?? props.hideDetails}
          trigger={{ title: info().title, subtitle: info().subtitle }}
          children={body()}
        />
      )
    },
  })
}

for (const name of [
  "list_mcp_resources",
  "read_mcp_resource",
  "mcp_auth",
  "agent_list",
  "task_output",
  "task_stop",
  "enter_worktree",
  "exit_worktree",
  "task_create",
  "task_get",
  "task_list",
  "task_update",
  "memory",
  "send_message",
  "schedule_cron",
])
  registerPlainTool(name)

/* Two events rather than results, like `plan_exit`: entering plan mode and starting a new
   context window both say everything they have to say in the row. */
for (const name of ["plan_enter", "new_context_window"]) registerPlainTool(name, { hideDetails: true })
