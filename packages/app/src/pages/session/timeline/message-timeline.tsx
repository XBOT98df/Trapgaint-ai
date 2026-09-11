import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Index,
  on,
  onCleanup,
  onMount,
  Show,
  untrack,
  type Accessor,
  type JSX,
} from "solid-js"
import { createStore, produce } from "solid-js/store"
import { Dynamic } from "solid-js/web"
import { useNavigate } from "@solidjs/router"
import { useMutation } from "@tanstack/solid-query"
import { createVirtualizer, defaultRangeExtractor, elementScroll, type VirtualItem } from "@tanstack/solid-virtual"
import { Accordion } from "@trapgaint-ai/ui/accordion"
import { Button } from "@trapgaint-ai/ui/button"
import { Card } from "@trapgaint-ai/ui/card"
import {
  CompactingDivider,
  ContextToolGroup,
  Message,
  MessageDivider,
  Part as MessagePart,
  partDefaultOpen,
  type UserActions,
} from "@trapgaint-ai/session-ui/message-part"
import { DiffChanges } from "@trapgaint-ai/ui/diff-changes"
import { FileIcon } from "@trapgaint-ai/ui/file-icon"
import { Icon } from "@trapgaint-ai/ui/icon"
import { IconButton } from "@trapgaint-ai/ui/icon-button"
import { Icon as IconV2 } from "@trapgaint-ai/ui/v2/icon"
import { IconButtonV2 } from "@trapgaint-ai/ui/v2/icon-button-v2"
import { DropdownMenu } from "@trapgaint-ai/ui/dropdown-menu"
import { MenuV2 } from "@trapgaint-ai/ui/v2/menu-v2"
import { Dialog } from "@trapgaint-ai/ui/dialog"
import { DialogFooter, DialogHeader, DialogTitleGroup, DialogV2 } from "@trapgaint-ai/ui/v2/dialog-v2"
import { InlineInput } from "@trapgaint-ai/ui/inline-input"
import { ButtonV2 } from "@trapgaint-ai/ui/v2/button-v2"
import { SessionRetry } from "@trapgaint-ai/session-ui/session-retry"
import { isScrollKeyTarget, scrollKey, scrollKeyOwner, ScrollView } from "@trapgaint-ai/ui/scroll-view"
import { StickyAccordionHeader } from "@trapgaint-ai/ui/sticky-accordion-header"
import { TextField } from "@trapgaint-ai/ui/text-field"
import { TextReveal } from "@trapgaint-ai/ui/text-reveal"
import { TextShimmer } from "@trapgaint-ai/ui/text-shimmer"
import { SolidThinkingOrb } from "@trapgaint-ai/session-ui/thinking-orb"
import { createIdlePhrase } from "@trapgaint-ai/session-ui/turn-activity"
import type {
  AssistantMessage,
  Message as MessageType,
  Part as PartType,
  ToolPart,
  UserMessage,
} from "@trapgaint-ai/sdk/v2"
import { showToast } from "@/utils/toast"
import { downloadSessionExport, fetchSessionExport, sessionExportFilename } from "@/utils/session-export"
import { getDirectory, getFilename } from "@trapgaint-ai/core/util/path"
import { Popover as KobaltePopover } from "@kobalte/core/popover"
import { normalize } from "@trapgaint-ai/session-ui/session-diff"
import { useFileComponent } from "@trapgaint-ai/ui/context/file"
import { shouldMarkBoundaryGesture, normalizeWheelDelta } from "@/pages/session/message-gesture"
import { SessionContextUsage } from "@/components/session-context-usage"
import { useDialog } from "@trapgaint-ai/ui/context/dialog"
import { useLanguage } from "@/context/language"
import { useSessionKey } from "@/pages/session/session-layout"
import { useServerSDK } from "@/context/server-sdk"
import { usePlatform } from "@/context/platform"
import { useSettings } from "@/context/settings"
import { useTabs } from "@/context/tabs"
import { legacySessionHref, requireServerKey, sessionHref } from "@/utils/session-route"
import { useSDK } from "@/context/sdk"
import { useSync } from "@/context/sync"
import { notifySessionTabsRemoved } from "@/components/titlebar-session-events"
import { sessionTitle } from "@/utils/session-title"
import { createConnectedMeasure } from "./measure"
import { createRowSizeEstimator, rowSizeBucket } from "./row-size-estimate"
import { observeElementOffsetReconnectAware, observeElementRectReconnectAware } from "./observe-element-offset"
import { createTimelineProjection } from "./projection"
import { MessageComment, SummaryDiff, TimelineRow, TimelineRowMap } from "./rows"
import { installScrollDebug, scrollDebugEnabled } from "./scroll-debug"
import type { ThinkingActivity } from "./timeline-row"
import { filterVirtualIndexes } from "./virtual-items"

const emptyMessages: MessageType[] = []
const emptyParts: PartType[] = []
const emptyTools: ToolPart[] = []
const emptyAssistantMessages: AssistantMessage[] = []
const idle = { type: "idle" as const }

type FramedTimelineRow = Exclude<TimelineRow.TimelineRow, { _tag: "TurnGap" }>
type TimelineRowByTag<T extends TimelineRow.TimelineRow["_tag"]> = Extract<TimelineRow.TimelineRow, { _tag: T }>

const timelineFallbackItemSize = 60
const timelineCache = new Map<string, { measurements: VirtualItem[]; toolOpen: Record<string, boolean | undefined> }>()

const taskDescription = (part: PartType, sessionID: string) => {
  if (part.type !== "tool" || part.tool !== "task") return
  const metadata = "metadata" in part.state ? part.state.metadata : undefined
  if (metadata?.sessionId !== sessionID) return
  const value = part.state.input?.description
  if (typeof value === "string" && value) return value
}

const boundaryTarget = (root: HTMLElement, target: EventTarget | null) => {
  const current = target instanceof Element ? target : undefined
  const nested = current?.closest("[data-scrollable]")
  if (!nested || nested === root) return root
  if (!(nested instanceof HTMLElement)) return root
  return nested
}

const markBoundaryGesture = (input: {
  root: HTMLDivElement
  target: EventTarget | null
  delta: number
  onMarkScrollGesture: (target?: EventTarget | null) => void
}) => {
  const target = boundaryTarget(input.root, input.target)
  if (target === input.root) {
    input.onMarkScrollGesture(input.root)
    return
  }
  if (
    shouldMarkBoundaryGesture({
      delta: input.delta,
      scrollTop: target.scrollTop,
      scrollHeight: target.scrollHeight,
      clientHeight: target.clientHeight,
    })
  ) {
    input.onMarkScrollGesture(input.root)
  }
}

/* The label the status line wears. Written out case by case so `t()` keeps its
   literal-key typing instead of widening to a bare string. */
function thinkingActivityLabel(activity: ThinkingActivity, language: ReturnType<typeof useLanguage>, idle: number) {
  switch (activity) {
    case "runningCommands":
      return language.t("ui.sessionTurn.status.runningCommands")
    case "gatheringContext":
      return language.t("ui.sessionTurn.status.gatheringContext")
    case "searchingCodebase":
      return language.t("ui.sessionTurn.status.searchingCodebase")
    case "searchingWeb":
      return language.t("ui.sessionTurn.status.searchingWeb")
    case "makingEdits":
      return language.t("ui.sessionTurn.status.makingEdits")
    case "delegating":
      return language.t("ui.sessionTurn.status.delegating")
    case "planning":
      return language.t("ui.sessionTurn.status.planning")
    case "thinking":
      return idleLabel(idle, language)
  }
}

/* With no call in flight the wording rotates, so a long stretch of reasoning
   does not sit under one frozen phrase. */
function idleLabel(index: number, language: ReturnType<typeof useLanguage>) {
  switch (index) {
    case 0:
      return language.t("ui.sessionTurn.status.idle.planning")
    case 1:
      return language.t("ui.sessionTurn.status.idle.working")
    case 2:
      return language.t("ui.sessionTurn.status.idle.weighing")
    case 3:
      return language.t("ui.sessionTurn.status.idle.lining")
    case 4:
      return language.t("ui.sessionTurn.status.idle.mulling")
    default:
      return language.t("ui.sessionTurn.status.idle.deciding")
  }
}

function TimelineThinkingRow(props: {
  reasoningHeading?: string
  showReasoningSummaries: boolean
  activity: ThinkingActivity
}) {
  const language = useLanguage()
  const idle = createIdlePhrase()
  const label = createMemo(() => thinkingActivityLabel(props.activity, language, idle()))

  return (
    <div data-slot="session-turn-thinking">
      <SolidThinkingOrb state="composing" size={20} />
      <TextShimmer text={label()} />
      <Show when={!props.showReasoningSummaries}>
        <TextReveal text={props.reasoningHeading} class="session-turn-thinking-heading" travel={25} duration={700} />
      </Show>
    </div>
  )
}

function TimelineDiffSummaryRow(props: { diffs: SummaryDiff[] }) {
  const language = useLanguage()
  const maxFiles = 10
  const [state, setState] = createStore({
    showAll: false,
    expanded: [] as string[],
  })
  const showAll = () => state.showAll
  const expanded = () => state.expanded
  const overflow = createMemo(() => Math.max(0, props.diffs.length - maxFiles))
  const visible = createMemo(() => (showAll() ? props.diffs : props.diffs.slice(0, maxFiles)))

  return (
    <div
      data-slot="session-turn-diffs"
      data-component="session-turn-diffs-group"
      data-show-all={showAll() || undefined}
    >
      <div data-slot="session-turn-diffs-header">
        <span data-slot="session-turn-diffs-label">
          {language.plural("ui.sessionTurn.diffs.changed", props.diffs.length)}
        </span>
        <DiffChanges changes={props.diffs} />
        <Show when={overflow() > 0}>
          <span data-slot="session-turn-diffs-toggle" onClick={() => setState("showAll", !showAll())}>
            {showAll() ? language.t("ui.sessionTurn.diffs.showLess") : language.t("ui.sessionTurn.diffs.showAll")}
          </span>
        </Show>
      </div>
      <div data-component="session-turn-diffs-content">
        <Accordion
          multiple
          style={{ "--sticky-accordion-offset": "44px" }}
          value={expanded()}
          onChange={(value) => setState("expanded", Array.isArray(value) ? value : value ? [value] : [])}
        >
          <For each={visible()}>
            {(diff) => {
              const opened = createMemo(() => expanded().includes(diff.file))

              return (
                <Accordion.Item value={diff.file}>
                  <StickyAccordionHeader>
                    <Accordion.Trigger>
                      <div data-slot="session-turn-diff-trigger">
                        <span data-slot="session-turn-diff-path">
                          <Show when={diff.file.includes("/")}>
                            <span data-slot="session-turn-diff-directory">{`\u202A${getDirectory(diff.file)}\u202C`}</span>
                          </Show>
                          <span data-slot="session-turn-diff-filename">{getFilename(diff.file)}</span>
                        </span>
                        <div data-slot="session-turn-diff-meta">
                          <span data-slot="session-turn-diff-changes">
                            <DiffChanges changes={diff} />
                          </span>
                          <span data-slot="session-turn-diff-chevron">
                            <Icon name="chevron-down" size="small" />
                          </span>
                        </div>
                      </div>
                    </Accordion.Trigger>
                  </StickyAccordionHeader>
                  <Accordion.Content>
                    <Show when={opened()}>
                      <TimelineDiffView diff={diff} />
                    </Show>
                  </Accordion.Content>
                </Accordion.Item>
              )
            }}
          </For>
        </Accordion>
        <Show when={!showAll() && overflow() > 0}>
          <div data-slot="session-turn-diffs-more" onClick={() => setState("showAll", true)}>
            {language.t("ui.sessionTurn.diffs.more", { count: String(overflow()) })}
          </div>
        </Show>
      </div>
    </div>
  )
}

function TimelineDiffView(props: { diff: SummaryDiff }) {
  const fileComponent = useFileComponent()
  const view = normalize(props.diff)

  return (
    <div data-slot="session-turn-diff-view" data-scrollable>
      <Dynamic component={fileComponent} mode="diff" virtualize={false} fileDiff={view.fileDiff} />
    </div>
  )
}

export function MessageTimeline(props: {
  actions?: UserActions
  scroll: { overflow: boolean; bottom: boolean; jump: boolean }
  onResumeScroll: () => void
  setScrollRef: (el: HTMLDivElement | undefined) => void
  onScheduleScrollState: (el: HTMLDivElement) => void
  onAutoScrollHandleScroll: () => void
  onMarkScrollGesture: (target?: EventTarget | null) => void
  hasScrollGesture: () => boolean
  onUserScroll: () => void
  onHistoryScroll: () => void
  onAutoScrollInteraction: (event: MouseEvent) => void
  shouldAnchorBottom: () => boolean
  centered: boolean
  setContentRef: (el: HTMLDivElement) => void
  userMessages: UserMessage[]
  anchor: (id: string) => string
  setRevealMessage?: (fn: (id: string) => void) => void
  setScrollToEnd?: (fn: () => void) => void
  /** Reads the window during which a card the reader expanded is still growing. */
  setHasToolResize?: (fn: () => boolean) => void
  setHistoryAnchor?: (handlers: { capture: () => void; restore: (done: boolean) => void }) => void
}) {
  let touchGesture: number | undefined

  const navigate = useNavigate()
  const serverSDK = useServerSDK()
  const sdk = useSDK()
  const sync = useSync()
  const settings = useSettings()
  const tabs = useTabs()
  const dialog = useDialog()
  const language = useLanguage()
  const { params, sessionKey } = useSessionKey()
  const ownerSessionKey = sessionKey()
  const cached = timelineCache.get(ownerSessionKey)
  const initialMeasurements = cached?.measurements
  const coldBottomMount = !initialMeasurements?.length && props.shouldAnchorBottom()
  const platform = usePlatform()

  const [listRoot, setListRoot] = createSignal<HTMLDivElement>()
  const sessionID = createMemo(() => params.id)
  const sessionStatus = createMemo(() => {
    const id = sessionID()
    if (!id) return idle
    return sync().data.session_status[id] ?? idle
  })
  const sessionMessages = createMemo(() => (sessionID() ? (sync().data.message[sessionID()!] ?? []) : []))
  const projectedMessages = createMemo(() => {
    const id = sessionID()
    if (!id) return []
    const visible = new Set(props.userMessages.map((message) => message.id))
    const boundary = sessionMessages().find((message) => message.role === "user" && !visible.has(message.id))?.id
    const messages = sync().data.session_message[id] ?? []
    if (!boundary) return messages
    const index = messages.findIndex((message) => message.id === boundary)
    return index < 0 ? messages : messages.slice(0, index)
  })
  const info = createMemo(() => {
    const id = sessionID()
    if (!id) return
    return sync().session.get(id)
  })
  const titleValue = createMemo(() => info()?.title)
  const titleLabel = createMemo(() => sessionTitle(titleValue()))
  const shareUrl = createMemo(() => info()?.share?.url)
  const shareEnabled = createMemo(() => sync().data.config.share !== "disabled")
  const parentID = createMemo(() => info()?.parentID)
  const parent = createMemo(() => {
    const id = parentID()
    if (!id) return
    return sync().session.get(id)
  })
  const parentMessages = createMemo(() => {
    const id = parentID()
    if (!id) return emptyMessages
    return sync().data.message[id] ?? emptyMessages
  })
  const parentTitle = createMemo(() => sessionTitle(parent()?.title) ?? language.t("command.session.new"))
  const getMsgParts = (msgId: string) => sync().data.part[msgId] ?? emptyParts
  const getMsgPart = (messageID: string, partID: string) => getMsgParts(messageID).find((part) => part.id === partID)
  const childTaskDescription = createMemo(() => {
    const id = sessionID()
    if (!id) return
    return parentMessages()
      .flatMap((message) => getMsgParts(message.id))
      .map((part) => taskDescription(part, id))
      .findLast((value): value is string => !!value)
  })
  const childTitle = createMemo(() => {
    if (!parentID()) return titleLabel() ?? ""
    if (childTaskDescription()) return childTaskDescription()
    const value = titleLabel()?.replace(/\s+\(@[^)]+ subagent\)$/, "")
    if (value) return value
    return language.t("command.session.new")
  })
  const showHeader = createMemo(() => !settings.general.newLayoutDesigns() && !!(titleValue() || parentID()))
  const projection = createTimelineProjection({
    messages: sessionMessages,
    userMessages: () => props.userMessages,
    sessionMessages: projectedMessages,
    parts: getMsgParts,
    status: sessionStatus,
    showReasoningSummaries: settings.general.showReasoningSummaries,
    inlineComments: settings.general.newLayoutDesigns,
  })
  const activeMessageID = projection.activeMessageID
  const assistantMessagesByParent = projection.assistantMessagesByParent
  const lastAssistantGroupKey = projection.lastAssistantGroupKey
  const messageByID = projection.messageByID
  const messageLastRowIndex = projection.messageLastRowIndex
  const messageRowIndex = projection.messageRowIndex
  const timelineRowByKey = projection.rowByKey
  const timelineRowIndexByKey = projection.rowIndexByKey
  const timelineRows = projection.rows

  type VisibleAnchor = { key: string; offset: number }
  let prependAnchor: VisibleAnchor | undefined
  let prependAnchorFrame: number | undefined
  let prependTrackFrame: number | undefined
  let prependLoading = false
  let viewportAnchor: VisibleAnchor | undefined
  let viewportAnchorFrame: number | undefined
  let viewportTrackFrame: number | undefined
  let viewportResizeObserver: ResizeObserver | undefined
  let viewportWidth = 0
  let viewportCorrecting = false
  /* Every frame of the correction below writes `scrollTop`, and every write raises a scroll
     event that reads as "the reader is near the top, page in more history". Paging in more
     history moves the correction's target again, so the two drove each other: one page turned
     into every page, and the transcript walked itself back to its first message. The writes are
     ours, so they are not scroll input — history paging has to sit the correction out.

     Only the `scroll` event, though. A wheel, touch, pointer or key event is the reader moving,
     and a correction that outlived those would hold them in place for as long as it ran, so
     those still cancel it outright. Nothing we write can raise one. */
  let prependCorrecting = false
  const clearPrependAnchor = () => {
    prependLoading = false
    prependCorrecting = false
    prependAnchor = undefined
    if (prependTrackFrame !== undefined) {
      cancelAnimationFrame(prependTrackFrame)
      prependTrackFrame = undefined
    }
    if (prependAnchorFrame === undefined) return
    cancelAnimationFrame(prependAnchorFrame)
    prependAnchorFrame = undefined
  }
  const capturePrependAnchor = () => {
    clearViewportAnchor()
    prependLoading = true
    updatePrependAnchor()
  }
  /* Reading the anchor is a layout flush over the rows above the viewport, and a trackpad
     scroll delivers several scroll events per frame — every one of which used to pay for it
     while history was loading, which is what made scrolling up through a loading transcript
     stall. Only the first read of a frame can matter (nothing moves in between), so the rest
     ride along. Still synchronous, so the correction frame below always sees the newest
     anchor rather than one captured a frame earlier. */
  const trackPrependAnchor = () => {
    if (prependTrackFrame !== undefined) return
    updatePrependAnchor()
    prependTrackFrame = requestAnimationFrame(() => {
      prependTrackFrame = undefined
    })
  }
  const readVisibleAnchor = (root: HTMLDivElement): VisibleAnchor | undefined => {
    const view = root.getBoundingClientRect()
    for (const element of root.querySelectorAll<HTMLElement>("[data-timeline-key]")) {
      const rect = element.getBoundingClientRect()
      if (rect.bottom <= view.top) continue
      if (rect.top >= view.bottom) break
      const key = element.dataset.timelineKey
      if (!key) break
      return { key, offset: rect.top - view.top }
    }
  }
  const updatePrependAnchor = () => {
    const root = listRoot()
    if (!root) return
    prependAnchor = readVisibleAnchor(root)
  }
  const restorePrependAnchor = (done: boolean) => {
    if (done) prependLoading = false
    applyPrependAnchor()
  }
  /** How far the anchor row has drifted from where the reader last saw it, in pixels, or
   *  `undefined` if the row is no longer part of the transcript at all.
   *
   *  A mounted row can be measured. A row that is not mounted still has a virtual measurement,
   *  and it needs one: a page of history is far taller than the render window, so the row the
   *  reader was looking at is routinely scrolled out of it by the very prepend this is
   *  correcting for. Reading only the element treated that as "nothing moved", and the
   *  correction settled having done nothing — the reader was left wherever the prepend dropped
   *  them, which is what asks for the next page. Both branches are the same quantity: the row's
   *  top in viewport space, less the viewport's own top, less where the reader had it. */
  const anchorDelta = (root: HTMLDivElement, anchor: VisibleAnchor) => {
    const top = root.getBoundingClientRect().top + anchor.offset
    const element = root.querySelector<HTMLElement>(`[data-timeline-key="${CSS.escape(anchor.key)}"]`)
    if (element) return element.getBoundingClientRect().top - top
    const index = timelineRowIndexByKey().get(anchor.key)
    if (index === undefined || !virtualContent) return undefined
    const item = virtualizer.measurementsCache[index]
    if (!item) return undefined
    // The same expression the row's own `top` style is built from, in viewport space.
    return virtualContent.getBoundingClientRect().top + item.start - (showHeader() ? 64 : 0) - top
  }
  const applyPrependAnchor = () => {
    const root = listRoot()
    if (!root || !prependAnchor) return
    if (prependAnchorFrame !== undefined) cancelAnimationFrame(prependAnchorFrame)
    let frames = 0
    let stable = 0
    prependCorrecting = true
    /* One frame past the last write, because the scroll event that write raises has not been
       delivered yet and would otherwise land after the flag was already down. */
    const settle = () => {
      prependAnchorFrame = requestAnimationFrame(() => {
        prependAnchorFrame = undefined
        prependCorrecting = false
      })
    }
    const apply = () => {
      prependAnchorFrame = undefined
      const anchor = prependAnchor
      if (!anchor) {
        prependCorrecting = false
        return
      }
      const delta = anchorDelta(root, anchor)
      if (delta === undefined) {
        // The row is gone rather than merely unrendered. Keep waiting only while the page that
        // replaces it is still arriving; there is nothing to hold once it has.
        if (!prependLoading) {
          prependAnchor = undefined
          settle()
          return
        }
      } else if (Math.abs(delta) > 0.5) {
        root.scrollTop += delta
        stable = 0
      } else {
        stable += 1
      }
      frames += 1
      if (stable >= 30 || frames >= 180) {
        if (!prependLoading) prependAnchor = undefined
        settle()
        return
      }
      prependAnchorFrame = requestAnimationFrame(apply)
    }
    prependAnchorFrame = requestAnimationFrame(apply)
  }

  const clearViewportAnchor = () => {
    viewportCorrecting = false
    viewportAnchor = undefined
    if (viewportTrackFrame !== undefined) cancelAnimationFrame(viewportTrackFrame)
    viewportTrackFrame = undefined
    if (viewportAnchorFrame !== undefined) cancelAnimationFrame(viewportAnchorFrame)
    viewportAnchorFrame = undefined
  }
  const trackViewportAnchor = () => {
    if (viewportCorrecting || prependLoading || prependCorrecting || props.shouldAnchorBottom()) return
    if (viewportTrackFrame !== undefined) return
    viewportTrackFrame = requestAnimationFrame(() => {
      viewportTrackFrame = undefined
      const root = listRoot()
      if (!root || viewportCorrecting || props.shouldAnchorBottom()) return
      viewportAnchor = readVisibleAnchor(root)
    })
  }
  const restoreViewportAnchor = () => {
    const root = listRoot()
    if (!root || !viewportAnchor || viewportAnchorFrame !== undefined) return
    let frames = 0
    let stable = 0
    let stableWidth = viewportWidth
    viewportCorrecting = true
    const settle = () => {
      viewportAnchorFrame = requestAnimationFrame(() => {
        viewportAnchorFrame = undefined
        viewportCorrecting = false
        viewportAnchor = readVisibleAnchor(root)
      })
    }
    const apply = () => {
      viewportAnchorFrame = undefined
      const anchor = viewportAnchor
      if (!anchor || prependLoading || prependCorrecting) {
        clearViewportAnchor()
        return
      }
      const delta = anchorDelta(root, anchor)
      if (delta === undefined) {
        clearViewportAnchor()
        return
      }
      const width = root.getBoundingClientRect().width
      const widthChanged = Math.abs(width - stableWidth) >= 0.5
      stableWidth = width
      viewportWidth = width
      if (Math.abs(delta) > 0.5) {
        root.scrollTop += delta
        stable = 0
      } else if (widthChanged) {
        stable = 0
      } else {
        stable += 1
      }
      frames += 1
      if (stable >= 8 || frames >= 90) {
        settle()
        return
      }
      viewportAnchorFrame = requestAnimationFrame(apply)
    }
    viewportAnchorFrame = requestAnimationFrame(apply)
  }

  const [toolOpen, setToolOpen] = createStore<Record<string, boolean | undefined>>(cached?.toolOpen ?? {})
  /* Opening a tool card is the one resize the reader asked for, so the bottom anchor has
     to stand down for it: re-pinning to the end would yank the card the click just
     expanded back out of view. The window covers the async part of the growth too — a
     deferred body, then shiki tokens for its output — and a shell card can be opened while
     its command is still running, so it rolls forward for as long as that one row keeps
     growing. Keyed to the row, because growth anywhere else is the turn still being
     written below, and following that is exactly what the reader still wants. */
  let toolResizeUntil = 0
  let toolResizeRowKey: string | undefined
  const hasToolResize = () => Date.now() < toolResizeUntil
  const setToolOpenByUser = (row: { userMessageID: string; group: { key: string } }, key: string, value: boolean) => {
    toolResizeRowKey = TimelineRow.assistantPartKey(row)
    toolResizeUntil = Date.now() + 900
    setToolOpen(key, value)
  }
  const [renderOverscan, setRenderOverscan] = createSignal(initialMeasurements?.length || coldBottomMount ? 6 : 20)
  let resizePinnedIndexes: number[] = []
  let resizePinFrame: number | undefined
  let virtualContent: HTMLDivElement | undefined
  /* Deliberately one stable function, not a fresh closure per row change. `getItemKey` is a
     dependency of the virtualiser's measurement memo and is compared by reference, so a new
     identity invalidates it — and that invalidation also clears `pendingMin`, the hint that
     lets a rebuild start at the first row which actually moved. The rebuild then walks the
     whole transcript, calling this for every row and re-deriving every start offset. Options
     are re-read whenever any reactive one changes, so that was O(all rows) per streaming
     token, and again on every scroll that flips `followOnAppend`. Reading the rows at call
     time keeps the identity fixed: only a changed count or a freshly measured row rebuilds,
     and a resize rebuilds from the row it touched. A row swapped in at an existing index
     keeps the previous size for one frame and is corrected by its own ResizeObserver, the
     same way every newly mounted row starts from `estimateSize`. */
  const itemKey = (index: number) => {
    // ResizeObserver can report a removed element after its row has left the projection.
    const row = untrack(timelineRows)[index]
    if (!row) return `removed:${index}`
    return TimelineRow.key(row)
  }
  /* What an unmeasured row is worth. A flat guess is fine while the transcript is short —
     nothing is unmeasured — and gets worse as it grows: a turn gap and an expanded diff are
     orders of magnitude apart, so thousands of rows all held at 60px put the total height and
     every offset above the viewport a long way out, and scrolling up into that unmeasured
     stretch is where the reader sees rows snap to their real height and the view lurch under
     them. The estimator learns each kind's real height from the rows that have been on screen,
     so the guess for the ones still unseen tracks the transcript instead of a constant. The
     seed is the old flat value, still the answer before anything of a kind is measured. Each
     unseen row takes its guess once, when first asked for, and holds it (see the pinning below):
     the guess tracks the transcript without moving a row the reader has already scrolled past. */
  const rowSize = createRowSizeEstimator(timelineFallbackItemSize)
  /* A session reopened in the same run restores the heights it measured last time, so the
     estimate starts calibrated rather than re-learning the transcript from the seed. */
  if (initialMeasurements?.length) {
    const rows = untrack(timelineRows)
    for (const measurement of initialMeasurements) {
      const row = rows[measurement.index]
      if (row) rowSize.record(rowSizeBucket(row), measurement.size)
    }
  }
  /* An unmeasured row's estimate is pinned to the first value it is asked for and never moves
     after. `rowSize.record` sharpens a kind's running mean as rows are measured, and a live
     estimate would hand every still-unseen row of that kind a new height the moment any one of
     them was measured — including the hundreds paged in above a reader who has scrolled up. Their
     `start` shifts with it, and on an append `anchorTo` is `"start"` (the reader is not following
     the bottom), so core does not compensate: the rows above the fold grow or shrink under the
     reader and the view they were reading drifts. It is the length-dependent scroll jump — bigger
     the more unmeasured history sits above the viewport, worse on every streamed row that triggers
     a fresh measurement. Pinning holds each guess still, so a later measurement elsewhere cannot
     move a row the reader has already passed. Measured rows never consult this (their real height
     lives in the virtualiser's own cache), and paged-in rows pin to a mean that is by then well
     calibrated from the tail the reader has scrolled through, so the guess stays good. */
  const frozenEstimate = new Map<string, number>()
  const estimateRowSize = (index: number) => {
    const row = untrack(timelineRows)[index]
    const key = row ? TimelineRow.key(row) : undefined
    if (key !== undefined) {
      const pinned = frozenEstimate.get(key)
      if (pinned !== undefined) return pinned
    }
    const value = rowSize.estimate(row ? rowSizeBucket(row) : undefined)
    if (key !== undefined) frozenEstimate.set(key, value)
    return value
  }
  const virtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>({
    get count() {
      return timelineRows().length
    },
    getScrollElement: () => listRoot() ?? null,
    observeElementOffset: observeElementOffsetReconnectAware,
    observeElementRect: observeElementRectReconnectAware,
    initialOffset: () => (props.shouldAnchorBottom() ? Number.MAX_SAFE_INTEGER : 0),
    initialMeasurementsCache: initialMeasurements,
    estimateSize: estimateRowSize,
    scrollToFn: (offset, options, instance) => {
      // Expose the computed range before core writes an anchor correction so the browser does not clamp it to the old height.
      if (virtualContent) virtualContent.style.height = `${instance.getTotalSize()}px`
      elementScroll(offset, options, instance)
    },
    getItemKey: itemKey,
    /* Core gates its whole preserve-the-reader's-place path on `anchorTo === "end"`, and that
       path is what compensates `scrollOffset` when rows are prepended. Deriving this from "is the
       app following the bottom" turned it off in the one case it exists for — history paged in
       underneath a reader who had scrolled up, uncompensated, so each page slid them further into
       the past and back within the top threshold that asks for the next one.

       Which is why a prepend in flight turns it on, and why it goes off again afterwards. Core
       keys that path off `didEdgeKeysChange`, and a growing count satisfies it, so a constant
       `"end"` ran it for every row the agent appended as well. On an append the anchor row's
       `start` ought to be unchanged and the compensation a no-op — except that `estimateSize`
       here is not a constant: `rowSize.record` sharpens each kind's estimate as rows are measured,
       every row's derived `start` shifts with it, and core answers that by writing `scrollOffset`
       back to hold the anchor. Driving core directly with a drifting estimate and 100 appends:
       99 programmatic `scrollTop` writes with `"end"`, 0 with `"start"`. Each of those raises a
       scroll event this component then does layout in, and each is a write towards the end for
       `createAutoScroll` to mistake for the reader coming back down. A transcript that fought the
       reader on every streamed row is one they cannot scroll.

       Appends have no use for the compensation anyway: rows arriving after the reader do not move
       the rows above them — provided their estimates hold still, which is why those are pinned (see
       `estimateRowSize`). Without the pin a measured append re-sharpened the estimate for the
       unmeasured history above the fold, and `"start"` left that shift uncompensated: the reader
       drifted a little on every streamed row. The two behaviours that want to stand down are gated
       separately: append following by `followOnAppend` below, and the resize pin by the wrapper on
       `resizeItem`. */
    get anchorTo() {
      return prependLoading || props.shouldAnchorBottom() ? "end" : "start"
    },
    /* Core follows the end itself whenever the row count grows and the scroller was within
       `scrollEndThreshold` of it — a separate path from the resize pin below, and one no
       predicate of ours gates. Tie it to whether the app is actually following, so a reader
       who has been left mid-card is not dragged down by the next row of the turn. */
    get followOnAppend() {
      return props.shouldAnchorBottom()
    },
    scrollEndThreshold: 80,
    get scrollMargin() {
      return showHeader() ? 64 : 0
    },
    overscan: 50,
    paddingEnd: 64,
    paddingStart: 64,
    rangeExtractor: (range) => {
      const id = activeMessageID()
      const active = id ? (messageLastRowIndex().get(id) ?? -1) : -1
      const indexes = defaultRangeExtractor({ ...range, overscan: renderOverscan() })
      return filterVirtualIndexes(
        [...new Set([...resizePinnedIndexes, ...indexes, ...(active < 0 ? [] : [active])])].sort((a, b) => a - b),
        range.count,
      )
    },
  })
  const resizeItem = virtualizer.resizeItem
  let resizeAnchorScheduled = false
  const anchorResizedBottom = () => {
    if (resizeAnchorScheduled || props.hasScrollGesture() || hasToolResize()) return
    resizeAnchorScheduled = true
    queueMicrotask(() => {
      resizeAnchorScheduled = false
      if (!props.shouldAnchorBottom() || props.hasScrollGesture() || hasToolResize()) return
      virtualizer.scrollToEnd()
    })
  }
  virtualizer.resizeItem = (index, size) => {
    // A real height for this row, so its kind's estimate for the rows still unseen sharpens
    // as the reader passes it. Recorded before the write, which only ever consumes it.
    const measuredRow = untrack(timelineRows)[index]
    if (measuredRow) rowSize.record(rowSizeBucket(measuredRow), size)
    const item = virtualizer.measurementsCache[index]
    const previous = item ? (virtualizer.itemSizeCache.get(item.key) ?? item.size) : undefined
    const root = listRoot()
    if (root && previous !== undefined && Math.abs(size - previous) > root.clientHeight) {
      const view = root.getBoundingClientRect()
      resizePinnedIndexes = [...root.querySelectorAll<HTMLElement>("[data-index]")]
        .filter((element) => {
          const rect = element.getBoundingClientRect()
          return rect.bottom > view.top && rect.top < view.bottom
        })
        .map((element) => Number(element.dataset.index))
      if (resizePinFrame !== undefined) cancelAnimationFrame(resizePinFrame)
      resizePinFrame = requestAnimationFrame(() => {
        resizePinFrame = requestAnimationFrame(() => {
          resizePinFrame = undefined
          resizePinnedIndexes = []
        })
      })
    }
    /* Core's own bottom pin runs ahead of `shouldAdjustScrollPositionOnItemSizeChange` and
       wins outright: any resize measured within `scrollEndThreshold` of the end re-pins to
       the end, whatever the predicate says. A chat sits at the end almost always, so a card
       the reader expanded there was dragged back down every frame it grew. Standing
       `anchorTo` down hands the call back to the predicate, which holds the reader's place.
       It stands down for the length of the reader's own resize, and for as long as the app
       is not following the bottom at all — a pin that fires while the reader is parked
       mid-history is the same yank arriving late. */
    const anchorTo = virtualizer.options.anchorTo
    const readerResize = hasToolResize()
    const suppress = readerResize || !props.shouldAnchorBottom()
    if (suppress) virtualizer.options.anchorTo = "start"
    try {
      resizeItem(index, size)
    } finally {
      virtualizer.options.anchorTo = anchorTo
    }
    // Rolled forward after the write, so the reads above still see the window that was
    // open when this resize arrived. Only this row keeps it open: a terminal streams for
    // as long as its command runs, while the assistant writing below should still follow.
    // Read off the projection rather than the measurement cache, which still holds the
    // pre-change indexes on the first resize after a row arrives — the row the reader
    // opened would answer to another row's key there, and the window would lapse mid-stream.
    if (readerResize && toolResizeRowKey !== undefined) {
      const row = untrack(timelineRows)[index]
      if (row && TimelineRow.key(row) === toolResizeRowKey) toolResizeUntil = Date.now() + 900
    }
    // Not while standing down: the anchor lands a frame later, so booking one here is how the
    // yank arrives just after the card the reader opened finally stops growing.
    if (root && !suppress) anchorResizedBottom()
  }
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item) => {
    // While a card the reader opened is growing, hold their place the way a scrolled-up
    // timeline does: compensate for growth above the range, leave the visible row alone.
    if (props.shouldAnchorBottom() && !hasToolResize()) return false
    const first = virtualizer.range?.startIndex
    return first !== undefined && item.index < first
  }
  const virtualItemByKey = createMemo(
    () => new Map(virtualizer.getVirtualItems().map((item) => [item.key, item] as const)),
  )
  const virtualRowKeys = createMemo(() => virtualizer.getVirtualItems().map((item) => item.key as string))
  createEffect(() => {
    props.setRevealMessage?.((id) => {
      const index = messageRowIndex().get(id)
      if (index === undefined) return
      virtualizer.scrollToIndex(index, { align: "center" })
    })
    props.setScrollToEnd?.(() => virtualizer.scrollToEnd())
    props.setHasToolResize?.(hasToolResize)
    props.setHistoryAnchor?.({ capture: capturePrependAnchor, restore: restorePrependAnchor })
  })

  let overscanFrame: number | undefined
  onMount(() => {
    overscanFrame = requestAnimationFrame(() => {
      if (props.shouldAnchorBottom()) virtualizer.scrollToEnd()
      overscanFrame = requestAnimationFrame(() => {
        overscanFrame = undefined
        if (renderOverscan() < 20) setRenderOverscan(20)
        if (props.shouldAnchorBottom()) virtualizer.scrollToEnd()
      })
    })
  })

  const maybeAnchorBottom = () => {
    if (timelineRows().length === 0) return
    if (!props.shouldAnchorBottom() || props.hasScrollGesture() || hasToolResize()) return
    if (resizePinFrame !== undefined) cancelAnimationFrame(resizePinFrame)
    clearPrependAnchor()
    if (prependAnchorFrame !== undefined) cancelAnimationFrame(prependAnchorFrame)
    virtualizer.scrollToEnd()
  }

  let measuredSessionKey = sessionKey()
  createEffect(() => {
    const key = sessionKey()
    timelineRows().length
    if (measuredSessionKey !== key) {
      measuredSessionKey = key
      virtualizer.measure()
    }
    maybeAnchorBottom()
  })

  onCleanup(() => {
    clearPrependAnchor()
    clearViewportAnchor()
    viewportResizeObserver?.disconnect()
    timelineCache.set(ownerSessionKey, { measurements: virtualizer.takeSnapshot(), toolOpen: { ...toolOpen } })
    while (timelineCache.size > 16) timelineCache.delete(timelineCache.keys().next().value!)
    if (resizePinFrame !== undefined) cancelAnimationFrame(resizePinFrame)
    if (overscanFrame !== undefined) cancelAnimationFrame(overscanFrame)
    props.setRevealMessage?.(() => {})
    props.setScrollToEnd?.(() => {})
    props.setHasToolResize?.(() => false)
    props.setHistoryAnchor?.({ capture: () => {}, restore: () => {} })
  })

  const [title, setTitle] = createStore({
    draft: "",
    editing: false,
    menuOpen: false,
    pendingRename: false,
    pendingShare: false,
  })
  let titleRef: HTMLInputElement | undefined

  const [share, setShare] = createStore({
    open: false,
    dismiss: null as "escape" | "outside" | null,
  })
  let more: HTMLButtonElement | undefined

  const bindListRoot = (root: HTMLDivElement) => {
    if (root === listRoot()) return
    viewportResizeObserver?.disconnect()
    setListRoot(root)
    props.setScrollRef(root)
    viewportWidth = root.getBoundingClientRect().width
    if (!props.shouldAnchorBottom()) viewportAnchor = readVisibleAnchor(root)
    viewportResizeObserver = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? root.getBoundingClientRect().width
      if (Math.abs(width - viewportWidth) < 0.5) return
      if (!viewportAnchor && !props.shouldAnchorBottom()) viewportAnchor = readVisibleAnchor(root)
      viewportWidth = width
      if (props.shouldAnchorBottom()) {
        clearViewportAnchor()
        virtualizer.scrollToEnd()
        return
      }
      restoreViewportAnchor()
    })
    viewportResizeObserver.observe(root)
    if (scrollDebugEnabled()) onCleanup(installScrollDebug(root))
  }

  const handleListWheel = (event: WheelEvent & { currentTarget: HTMLDivElement }) => {
    if (!prependLoading) clearPrependAnchor()
    clearViewportAnchor()
    const root = event.currentTarget
    const delta = normalizeWheelDelta({
      deltaY: event.deltaY,
      deltaMode: event.deltaMode,
      rootHeight: root.clientHeight,
    })
    if (!delta) return
    markBoundaryGesture({ root, target: event.target, delta, onMarkScrollGesture: props.onMarkScrollGesture })
  }

  const handleListTouchStart = (event: TouchEvent) => {
    if (!prependLoading) clearPrependAnchor()
    clearViewportAnchor()
    touchGesture = event.touches[0]?.clientY
  }

  const handleListTouchMove = (event: TouchEvent & { currentTarget: HTMLDivElement }) => {
    const next = event.touches[0]?.clientY
    const prev = touchGesture
    touchGesture = next
    if (next === undefined || prev === undefined) return

    const delta = prev - next
    if (!delta) return

    markBoundaryGesture({
      root: event.currentTarget,
      target: event.target,
      delta,
      onMarkScrollGesture: props.onMarkScrollGesture,
    })
  }

  const handleListTouchEnd = () => {
    touchGesture = undefined
  }

  const handleListPointerDown = (event: PointerEvent & { currentTarget: HTMLDivElement }) => {
    if (!prependLoading) clearPrependAnchor()
    clearViewportAnchor()
    props.onMarkScrollGesture(event.target)
  }

  const handleListPointerMove = (event: PointerEvent) => {
    if (event.buttons !== 1) return
    props.onMarkScrollGesture(event.target)
  }

  const handleListKeyDown = (event: KeyboardEvent & { currentTarget: HTMLDivElement }) => {
    const key = scrollKey(event)
    if (!key) return
    if (!isScrollKeyTarget(event.target, key)) return
    if (scrollKeyOwner(event.currentTarget, event.target, key) !== event.currentTarget) return
    if (!prependLoading) clearPrependAnchor()
    clearViewportAnchor()
    props.onMarkScrollGesture(event.currentTarget)
  }

  const handleListScroll = (event: Event & { currentTarget: HTMLDivElement }) => {
    if (prependLoading) trackPrependAnchor()
    const width = event.currentTarget.getBoundingClientRect().width
    const viewportWidthChanged = Math.abs(width - viewportWidth) >= 0.5
    if (viewportWidthChanged) {
      viewportWidth = width
      if (props.shouldAnchorBottom()) {
        clearViewportAnchor()
        virtualizer.scrollToEnd()
      } else {
        restoreViewportAnchor()
      }
    }
    if (!prependLoading && !prependCorrecting && !viewportCorrecting) trackViewportAnchor()
    props.onScheduleScrollState(event.currentTarget)
    if (!prependCorrecting && !viewportCorrecting && !viewportWidthChanged) props.onHistoryScroll()
    if (prependCorrecting || viewportCorrecting) return
    if (!props.hasScrollGesture()) return
    props.onUserScroll()
    props.onAutoScrollHandleScroll()
    props.onMarkScrollGesture(event.currentTarget)
  }

  onCleanup(() => {
    props.setScrollRef(undefined)
  })

  const viewShare = () => {
    const url = shareUrl()
    if (!url) return
    platform.openExternal(url)
  }

  const errorMessage = (err: unknown) => {
    if (err && typeof err === "object" && "data" in err) {
      const data = (err as { data?: { message?: string } }).data
      if (data?.message) return data.message
    }
    if (err instanceof Error) return err.message
    return language.t("common.requestFailed")
  }

  const shareMutation = useMutation(() => ({
    mutationFn: (id: string) => serverSDK().client.session.share({ sessionID: id }),
    onError: (err) => {
      console.error("Failed to share session", err)
    },
  }))

  const unshareMutation = useMutation(() => ({
    mutationFn: (id: string) => serverSDK().client.session.unshare({ sessionID: id }),
    onError: (err) => {
      console.error("Failed to unshare session", err)
    },
  }))

  const titleMutation = useMutation(() => ({
    mutationFn: (input: { id: string; title: string }) =>
      sdk().api.session.rename({ sessionID: input.id, title: input.title }),
    onSuccess: (_, input) => {
      sync().set(
        produce((draft) => {
          const index = draft.session.findIndex((s) => s.id === input.id)
          if (index !== -1) draft.session[index].title = input.title
        }),
      )
      setTitle("editing", false)
    },
    onError: (err) => {
      showToast({
        title: language.t("common.requestFailed"),
        description: errorMessage(err),
      })
    },
  }))

  const shareSession = () => {
    const id = sessionID()
    if (!id || shareMutation.isPending) return
    if (!shareEnabled()) return
    shareMutation.mutate(id)
  }

  const unshareSession = () => {
    const id = sessionID()
    if (!id || unshareMutation.isPending) return
    if (!shareEnabled()) return
    unshareMutation.mutate(id)
  }
  const copyShareUrl = () => {
    const url = shareUrl()
    if (!url) return
    void navigator.clipboard
      .writeText(url)
      .then(() =>
        showToast({
          variant: "success",
          icon: "circle-check",
          title: language.t("session.share.copy.copied"),
          description: url,
        }),
      )
      .catch((err: unknown) =>
        showToast({
          title: language.t("common.requestFailed"),
          description: errorMessage(err),
        }),
      )
  }
  const selectShareUrlText: JSX.EventHandler<HTMLDivElement, MouseEvent> = (event) => {
    const selection = window.getSelection()
    if (!selection) return
    const range = document.createRange()
    range.selectNodeContents(event.currentTarget)
    selection.removeAllRanges()
    selection.addRange(range)
  }

  createEffect(
    on(
      sessionKey,
      () =>
        setTitle({
          draft: "",
          editing: false,
          menuOpen: false,
          pendingRename: false,
          pendingShare: false,
        }),
      { defer: true },
    ),
  )

  createEffect(
    on(
      () => [parentID(), childTaskDescription()] as const,
      ([id, description]) => {
        if (!id || description) return
        if (sync().data.message[id] !== undefined) return
        void sync().session.sync(id)
      },
      { defer: true },
    ),
  )

  const openTitleEditor = () => {
    if (!sessionID() || parentID()) return
    setTitle({ editing: true, draft: titleLabel() ?? "" })
    requestAnimationFrame(() => {
      if (!titleRef) return
      titleRef.focus()
      titleRef.select()
    })
  }

  const closeTitleEditor = () => {
    if (titleMutation.isPending) return
    setTitle("editing", false)
  }

  const saveTitleEditor = () => {
    const id = sessionID()
    if (!id) return
    if (titleMutation.isPending) return

    const next = title.draft.trim()
    if (!next || next === (titleLabel() ?? "")) {
      setTitle("editing", false)
      return
    }

    titleMutation.mutate({ id, title: next })
  }

  const navigateAfterSessionRemoval = (sessionID: string, parentID?: string, nextSessionID?: string) => {
    if (params.id !== sessionID) return
    const href = (id: string) =>
      params.serverKey ? sessionHref(requireServerKey(params.serverKey), id) : legacySessionHref(sdk().directory, id)
    if (parentID) {
      navigate(href(parentID))
      return
    }
    if (nextSessionID) {
      navigate(href(nextSessionID))
      return
    }
    if (params.serverKey) {
      tabs.newDraft({ server: requireServerKey(params.serverKey), directory: sdk().directory })
      return
    }
    navigate(`/${params.dir}/session`)
  }

  const exportSession = async (sessionID: string) => {
    try {
      const data = await fetchSessionExport({
        sessionID,
        client: sdk().client,
      })
      const filename = sessionExportFilename(data.info)
      downloadSessionExport(filename, data)
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("toast.session.export.success.title"),
        description: language.t("toast.session.export.success.description", { filename }),
      })
    } catch (err) {
      showToast({
        variant: "error",
        title: language.t("toast.session.export.failed.title"),
        description: err instanceof Error ? err.message : language.t("toast.session.export.failed.description"),
      })
    }
  }

  const archiveSession = async (sessionID: string) => {
    const session = sync().session.get(sessionID)
    if (!session) return
    if ((await sdk().protocol) !== "v1") return

    const sessions = sync().data.session ?? []
    const index = sessions.findIndex((s) => s.id === sessionID)
    const nextSession = index === -1 ? undefined : (sessions[index + 1] ?? sessions[index - 1])

    await sdk()
      .client.session.update({ sessionID, directory: sdk().directory, time: { archived: Date.now() } })
      .then(() => {
        sync().set(
          produce((draft) => {
            const index = draft.session.findIndex((s) => s.id === sessionID)
            if (index !== -1) draft.session.splice(index, 1)
          }),
        )
        sync().session.evict(sessionID)
        navigateAfterSessionRemoval(sessionID, session.parentID, nextSession?.id)
        notifySessionTabsRemoved({ directory: sdk().directory, sessionIDs: [sessionID] })
      })
      .catch((err) => {
        showToast({
          title: language.t("common.requestFailed"),
          description: errorMessage(err),
        })
      })
  }

  const deleteSession = async (sessionID: string) => {
    const session = sync().session.get(sessionID)
    if (!session) return false

    const sessions = (sync().data.session ?? []).filter((s) => !s.parentID && !s.time?.archived)
    const index = sessions.findIndex((s) => s.id === sessionID)
    const nextSession = index === -1 ? undefined : (sessions[index + 1] ?? sessions[index - 1])

    const result = await sdk()
      .api.session.remove({ sessionID })
      .then(() => true)
      .catch((err) => {
        showToast({
          title: language.t("session.delete.failed.title"),
          description: errorMessage(err),
        })
        return false
      })

    if (!result) return false

    const removed = new Set<string>([sessionID])
    const byParent = new Map<string, string[]>()
    for (const item of sync().data.session) {
      const parentID = item.parentID
      if (!parentID) continue
      const existing = byParent.get(parentID)
      if (existing) {
        existing.push(item.id)
        continue
      }
      byParent.set(parentID, [item.id])
    }

    const stack = [sessionID]
    while (stack.length) {
      const parentID = stack.pop()
      if (!parentID) continue

      const children = byParent.get(parentID)
      if (!children) continue

      for (const child of children) {
        if (removed.has(child)) continue
        removed.add(child)
        stack.push(child)
      }
    }

    navigateAfterSessionRemoval(sessionID, session.parentID, nextSession?.id)

    sync().set(
      produce((draft) => {
        draft.session = draft.session.filter((s) => !removed.has(s.id))
      }),
    )

    for (const id of removed) {
      sync().session.evict(id)
    }
    notifySessionTabsRemoved({ directory: sdk().directory, sessionIDs: [...removed] })
    return true
  }

  const navigateParent = () => {
    const id = parentID()
    if (!id) return
    navigate(
      params.serverKey ? sessionHref(requireServerKey(params.serverKey), id) : legacySessionHref(sdk().directory, id),
    )
  }

  function DialogDeleteSession(props: { sessionID: string }) {
    const name = createMemo(
      () => sessionTitle(sync().session.get(props.sessionID)?.title) ?? language.t("command.session.new"),
    )
    const handleDelete = async () => {
      await deleteSession(props.sessionID)
      dialog.close()
    }

    if (settings.general.newLayoutDesigns())
      return (
        <DialogV2 fit>
          <DialogHeader hideClose>
            <DialogTitleGroup
              title={language.t("session.delete.title")}
              description={language.t("session.delete.confirm", { name: name() })}
            />
          </DialogHeader>
          <DialogFooter>
            <ButtonV2 variant="ghost" onClick={() => dialog.close()}>
              {language.t("common.cancel")}
            </ButtonV2>
            <ButtonV2 variant="danger" onClick={handleDelete}>
              {language.t("session.delete.button")}
            </ButtonV2>
          </DialogFooter>
        </DialogV2>
      )

    return (
      <Dialog title={language.t("session.delete.title")} fit>
        <div class="flex flex-col gap-4 pl-6 pr-2.5 pb-3">
          <div class="flex flex-col gap-1">
            <span class="text-14-regular text-text-strong">
              {language.t("session.delete.confirm", { name: name() })}
            </span>
          </div>
          <div class="flex justify-end gap-2">
            <Button variant="ghost" size="large" onClick={() => dialog.close()}>
              {language.t("common.cancel")}
            </Button>
            <Button variant="primary" size="large" onClick={handleDelete}>
              {language.t("session.delete.button")}
            </Button>
          </div>
        </div>
      </Dialog>
    )
  }

  const workingTurn = (userMessageID: string) => sessionStatus().type !== "idle" && activeMessageID() === userMessageID

  const turnDurationMs = (userMessageID: string) => {
    const message = messageByID().get(userMessageID)
    if (!message || message.role !== "user") return
    const end = (assistantMessagesByParent().get(userMessageID) ?? emptyAssistantMessages).reduce<number | undefined>(
      (max, item) => {
        const completed = item.time.completed
        if (typeof completed !== "number") return max
        if (max === undefined) return completed
        return Math.max(max, completed)
      },
      undefined,
    )
    if (typeof end !== "number") return
    if (end < message.time.created) return
    return end - message.time.created
  }

  const assistantCopyPartID = (userMessageID: string) => {
    if (workingTurn(userMessageID)) return null
    const messages = assistantMessagesByParent().get(userMessageID) ?? emptyAssistantMessages

    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i]
      if (!message) continue

      const parts = getMsgParts(message.id)
      for (let j = parts.length - 1; j >= 0; j--) {
        const part = parts[j]
        if (!part || part.type !== "text" || !part.text?.trim()) continue
        return part.id
      }
    }
  }

  /* A run of tool calls starts life as a lone `part` group and is promoted to a
     `context` group once the second call lands. The row keeps its identity across that
     switch (row-reconciliation.ts) so its measured height and open state survive the
     promotion, which means the branch below has to be reactive: a plain `if` read the
     group type once and left a promoted run drawing only its first call. */
  function AssistantContextGroup(props: { row: Accessor<TimelineRowMap["AssistantPart"]>; onSizeChange?: () => void }) {
    const row = () => props.row()
    const onSizeChange = () => props.onSizeChange?.()
    const parts = createMemo(() => {
      const group = row().group
      if (group.type !== "context") return emptyTools
      return group.refs
        .map((ref) => getMsgPart(ref.messageID, ref.partID))
        .filter((part): part is ToolPart => part?.type === "tool")
    })
    const contextOpenKey = () => `context:${row().group.key}`
    const open = createMemo(() => toolOpen[contextOpenKey()])
    /* A run is promoted to a group the moment its second call lands, so the group can
       form around a card the reader already had open. Reading their state first is what
       keeps that card on screen: deciding the group purely from the preferences would
       fold the reader's own terminal away the moment the next call arrived. */
    const defaultOpen = createMemo(() =>
      parts().some(
        (part) =>
          toolOpen[part.id] ??
          partDefaultOpen(part, settings.general.shellToolPartsExpanded(), settings.general.editToolPartsExpanded()),
      ),
    )

    return (
      <ContextToolGroup
        parts={parts()}
        open={open()}
        defaultOpen={defaultOpen()}
        onOpenChange={(value) => setToolOpenByUser(row(), contextOpenKey(), value)}
        busy={workingTurn(row().userMessageID) && lastAssistantGroupKey().get(row().userMessageID) === row().group.key}
        onSizeChange={onSizeChange}
        renderPart={(part) => {
          const message = createMemo(() => messageByID().get(part().messageID))
          const memberDefaultOpen = createMemo(() =>
            partDefaultOpen(
              part(),
              settings.general.shellToolPartsExpanded(),
              settings.general.editToolPartsExpanded(),
            ),
          )

          return (
            <Show when={message()}>
              {(message) => (
                <MessagePart
                  part={part()}
                  message={message()}
                  useV2Actions={settings.general.newLayoutDesigns()}
                  defaultOpen={memberDefaultOpen()}
                  toolOpen={toolOpen[part().id] ?? memberDefaultOpen()}
                  onToolOpenChange={(value) => setToolOpenByUser(row(), part().id, value)}
                  deferToolContent
                  virtualizeDiff={false}
                  onContentRendered={onSizeChange}
                />
              )}
            </Show>
          )
        }}
      />
    )
  }

  function AssistantSinglePart(props: { row: Accessor<TimelineRowMap["AssistantPart"]>; onSizeChange?: () => void }) {
    const row = () => props.row()
    const onSizeChange = () => props.onSizeChange?.()
    const message = createMemo(() => {
      const group = row().group
      if (group.type !== "part") return
      return messageByID().get(group.ref.messageID)
    })
    const part = createMemo(() => {
      const group = row().group
      if (group.type !== "part") return
      return getMsgPart(group.ref.messageID, group.ref.partID)
    })
    const defaultOpen = createMemo(() => {
      const item = part()
      if (!item) return
      return partDefaultOpen(item, settings.general.shellToolPartsExpanded(), settings.general.editToolPartsExpanded())
    })

    return (
      <Show when={message()}>
        {(message) => (
          <Show when={part()}>
            {(part) => (
              <MessagePart
                part={part()}
                message={message()}
                showAssistantCopyPartID={assistantCopyPartID(row().userMessageID)}
                turnDurationMs={turnDurationMs(row().userMessageID)}
                useV2Actions={settings.general.newLayoutDesigns()}
                defaultOpen={defaultOpen()}
                toolOpen={toolOpen[part().id] ?? defaultOpen()}
                onToolOpenChange={(open) => setToolOpenByUser(row(), part().id, open)}
                deferToolContent
                virtualizeDiff={false}
                onContentRendered={onSizeChange}
              />
            )}
          </Show>
        )}
      </Show>
    )
  }

  const renderAssistantPartGroup = (row: Accessor<TimelineRowMap["AssistantPart"]>, onSizeChange?: () => void) => (
    <Show
      when={row().group.type === "context"}
      fallback={<AssistantSinglePart row={row} onSizeChange={onSizeChange} />}
    >
      <AssistantContextGroup row={row} onSizeChange={onSizeChange} />
    </Show>
  )

  function TimelineRowFrame(input: { row: Accessor<FramedTimelineRow>; children: JSX.Element }) {
    const anchor = () => {
      const row = input.row()
      return row._tag === "CommentStrip" || (row._tag === "UserMessage" && row.anchor)
    }
    // The frame owns the whole vertical rhythm of an assistant turn. A call is a
    // line of the response, not a block after it: it follows the sentence that
    // introduced it by a hair, and one call after another reads as consecutive
    // lines. Prose gets a paragraph's worth of room — a note that carries on
    // from a call a little less, since the two are one step of the work.
    const gap = () => {
      const row = input.row()
      if (row._tag !== "AssistantPart") return
      if (!row.previousAssistantPart) return row.kind === "tool" ? "4px" : "12px"
      if (row.previousKind === "tool") return row.kind === "tool" ? "0px" : "6px"
      return row.kind === "tool" ? "2px" : "12px"
    }

    return (
      <div
        id={anchor() ? props.anchor(input.row().userMessageID) : undefined}
        data-message-id={input.row().userMessageID}
        data-timeline-row={input.row()._tag}
        classList={{
          "min-w-0 w-full max-w-full": true,
          // One reading column for the whole transcript, at Claude Code's width:
          // 768px keeps a line of prose at a length the eye can track instead of
          // letting it run the width of a 1600px window.
          "md:max-w-3xl": props.centered,
          "md:mx-auto": props.centered,
        }}
        style={gap() ? { "padding-top": gap() } : undefined}
      >
        <div data-component="session-turn" class="min-w-0 w-full relative" style={{ height: "auto" }}>
          {input.children}
        </div>
      </div>
    )
  }

  const renderTimelineRow = (row: Accessor<TimelineRow.TimelineRow>, onSizeChange?: () => void) => {
    switch (row()._tag) {
      case "TurnGap":
        return <div data-timeline-row="TurnGap" aria-hidden="true" class="h-6" />
      case "CommentStrip": {
        const commentStripRow = row as Accessor<TimelineRowByTag<"CommentStrip">>
        const comments = createMemo(() =>
          getMsgParts(commentStripRow().userMessageID).flatMap((part) => MessageComment.fromPart(part) ?? []),
        )
        return (
          <TimelineRowFrame row={commentStripRow}>
            <div class="w-full px-4 md:px-5 pb-2">
              <div class="ms-auto max-w-[82%] overflow-x-auto no-scrollbar">
                <div class="flex w-max min-w-full justify-end gap-2">
                  <Index each={comments()}>
                    {(comment) => (
                      <div
                        classList={{
                          "shrink-0 max-w-[260px] rounded-[6px] border-border-weak-base bg-background-stronger px-2.5 py-2": true,
                          "border-[0.5px]": settings.general.newLayoutDesigns(),
                          border: !settings.general.newLayoutDesigns(),
                        }}
                      >
                        <div class="flex items-center gap-1.5 min-w-0 text-11-medium text-text-strong">
                          <FileIcon node={{ path: comment().path, type: "file" }} class="size-3.5 shrink-0" />
                          <span class="truncate">{getFilename(comment().path)}</span>
                          <Show when={comment().selection}>
                            {(selection) => (
                              <span class="shrink-0 text-text-weak">
                                {selection().startLine === selection().endLine
                                  ? `:${selection().startLine}`
                                  : `:${selection().startLine}-${selection().endLine}`}
                              </span>
                            )}
                          </Show>
                        </div>
                        <div class="pt-1 text-12-regular text-text-strong whitespace-pre-wrap break-words">
                          {comment().comment}
                        </div>
                      </div>
                    )}
                  </Index>
                </div>
              </div>
            </div>
          </TimelineRowFrame>
        )
      }
      case "UserMessage": {
        const userMessageRow = row as Accessor<TimelineRowByTag<"UserMessage">>
        const message = createMemo(() => {
          const m = messageByID().get(userMessageRow().userMessageID)
          if (m?.role === "user") return m
        })
        const messageComments = createMemo(() => {
          if (!settings.general.newLayoutDesigns()) return []
          return getMsgParts(userMessageRow().userMessageID).flatMap((part) => MessageComment.fromPart(part) ?? [])
        })
        return (
          <TimelineRowFrame row={userMessageRow}>
            <Show when={message()}>
              {(message) => (
                <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
                  <div data-slot="session-turn-message-content" aria-live="off">
                    <Message
                      message={message()}
                      parts={getMsgParts(userMessageRow().userMessageID)}
                      actions={props.actions}
                      useV2Actions={settings.general.newLayoutDesigns()}
                      comments={messageComments()}
                    />
                  </div>
                </div>
              )}
            </Show>
          </TimelineRowFrame>
        )
      }
      case "TurnDivider": {
        const turnDividerRow = row as Accessor<TimelineRowByTag<"TurnDivider">>
        return (
          <TimelineRowFrame row={turnDividerRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <Show
                when={turnDividerRow().label === "interrupted"}
                fallback={
                  <div data-slot="session-turn-compaction">
                    {/* The row only carries whether the compaction is still running; the elapsed
                        clock is read here so a per-second value never enters a keyed, diffed row.
                        The turn's own user message is the start — it is written before the
                        summarisation begins, and it is in this map because the same message list
                        produced this row. */}
                    <Show
                      when={turnDividerRow().pending}
                      fallback={<MessageDivider label={language.t("ui.messagePart.compaction")} />}
                    >
                      <CompactingDivider startedAt={messageByID().get(turnDividerRow().userMessageID)?.time.created} />
                    </Show>
                  </div>
                }
              >
                <div data-slot="session-turn-thinking">
                  <SolidThinkingOrb state="composing" size={20} paused={true} />
                  <span class="text-14-medium text-text-weak -ml-1">Hold that thought...</span>
                </div>
              </Show>
            </div>
          </TimelineRowFrame>
        )
      }
      case "AssistantPart": {
        const assistantPartRow = row as Accessor<TimelineRowByTag<"AssistantPart">>
        return (
          <TimelineRowFrame row={assistantPartRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <div
                data-slot="session-turn-assistant-content"
                aria-hidden={workingTurn(assistantPartRow().userMessageID)}
              >
                {renderAssistantPartGroup(assistantPartRow, onSizeChange)}
              </div>
            </div>
          </TimelineRowFrame>
        )
      }
      case "Thinking": {
        const thinkingRow = row as Accessor<TimelineRowByTag<"Thinking">>
        return (
          <TimelineRowFrame row={thinkingRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <TimelineThinkingRow
                reasoningHeading={thinkingRow().reasoningHeading}
                showReasoningSummaries={settings.general.showReasoningSummaries()}
                activity={thinkingRow().activity}
              />
            </div>
          </TimelineRowFrame>
        )
      }
      case "Retry": {
        const retryRow = row as Accessor<TimelineRowByTag<"Retry">>
        return (
          <TimelineRowFrame row={retryRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <SessionRetry status={sessionStatus()} show={activeMessageID() === retryRow().userMessageID} />
            </div>
          </TimelineRowFrame>
        )
      }
      case "DiffSummary": {
        return null
      }
      case "Error": {
        const errorRow = row as Accessor<TimelineRowByTag<"Error">>
        return (
          <TimelineRowFrame row={errorRow}>
            <div data-slot="session-turn-message-container" class="w-full px-4 md:px-5">
              <Card variant="error" class="error-card">
                {errorRow().text}
              </Card>
            </div>
          </TimelineRowFrame>
        )
      }
    }
  }

  function TimelineRowView(props: { row: TimelineRow.TimelineRow; onSizeChange?: () => void }) {
    return renderTimelineRow(() => props.row, props.onSizeChange)
  }

  function VirtualTimelineRow(props: { rowKey: string }) {
    let element: HTMLDivElement
    const initialItem = virtualItemByKey().get(props.rowKey)!
    const initialRow = timelineRowByKey().get(props.rowKey)!
    const item = createMemo(() => virtualItemByKey().get(props.rowKey) ?? initialItem)
    const row = createMemo(() => timelineRowByKey().get(props.rowKey) ?? initialRow)
    const tool = () => {
      const value = row()
      if (value._tag !== "AssistantPart" || value.group.type !== "part") return
      const part = getMsgPart(value.group.ref.messageID, value.group.ref.partID)
      if (part?.type === "tool") return part
    }
    // A grouped run can carry the same slow-to-measure diffs a standalone edit
    // row does, so it keeps its cached height until the content reports back.
    const groupTools = () => {
      const value = row()
      if (value._tag !== "AssistantPart" || value.group.type !== "context") return emptyTools
      return value.group.refs
        .map((ref) => getMsgPart(ref.messageID, ref.partID))
        .filter((part): part is ToolPart => part?.type === "tool")
    }
    const asyncFile = () =>
      [tool(), ...groupTools()].some((part) => ["edit", "write", "apply_patch"].includes(part?.tool ?? ""))
    const [ready, setReady] = createSignal(initialItem.size <= timelineFallbackItemSize || !asyncFile())
    const contentMeasure = createConnectedMeasure<HTMLDivElement>((node) => virtualizer.measureElement(node))

    onMount(() => virtualizer.measureElement(element))

    createEffect(
      on(
        () => item().index,
        () => {
          virtualizer.measureElement(element)
        },
        { defer: true },
      ),
    )

    onCleanup(() => contentMeasure.cancel())

    return (
      <div
        data-timeline-key={props.rowKey}
        style={{
          position: "absolute",
          top: `${item().start - (showHeader() ? 64 : 0)}px`,
          left: "0",
          width: "100%",
          height: `${item().size}px`,
          overflow: "clip",
          // Rounded virtual measurements can otherwise clip a framed row's outer paint.
          "overflow-clip-margin": row()._tag === "TurnGap" ? undefined : "0.5px",
        }}
      >
        <div
          ref={(value) => {
            element = value
          }}
          data-index={item().index}
          style={{ "min-height": ready() ? undefined : `${initialItem.size}px` }}
        >
          <TimelineRowView
            row={row()}
            onSizeChange={() => {
              setReady(true)
              contentMeasure.schedule(element)
            }}
          />
        </div>
      </div>
    )
  }

  return (
    <div class="relative w-full h-full min-w-0">
      <div
        class="absolute left-1/2 -translate-x-1/2 z-[60] pointer-events-none transition-all duration-200 ease-out"
        classList={{
          "bottom-8": settings.general.newLayoutDesigns(),
          "bottom-6": !settings.general.newLayoutDesigns(),
          "opacity-100 translate-y-0 scale-100": props.scroll.overflow && props.scroll.jump,
          "opacity-0 translate-y-2 pointer-events-none": !props.scroll.overflow || !props.scroll.jump,
          "scale-[0.8]": (!props.scroll.overflow || !props.scroll.jump) && settings.general.newLayoutDesigns(),
          "scale-95": (!props.scroll.overflow || !props.scroll.jump) && !settings.general.newLayoutDesigns(),
        }}
      >
        <Show
          when={settings.general.newLayoutDesigns()}
          fallback={
            <button
              type="button"
              aria-label={language.t("session.messages.jumpToLatest")}
              class="pointer-events-auto flex items-center justify-center w-10 h-8 bg-transparent border-none cursor-pointer p-0 group"
              onClick={props.onResumeScroll}
            >
              <div
                class="flex items-center justify-center w-8 h-6 rounded-[6px] border border-border-weaker-base bg-[color-mix(in_srgb,var(--surface-raised-stronger-non-alpha)_80%,transparent)] backdrop-blur-[0.75px] transition-colors group-hover:border-[var(--border-weak-base)] group-hover:[--icon-base:var(--icon-hover)]"
                style={{
                  "box-shadow":
                    "0 51px 60px 0 rgba(0,0,0,0.10), 0 15px 18px 0 rgba(0,0,0,0.12), 0 6.386px 7.513px 0 rgba(0,0,0,0.12), 0 2.31px 2.717px 0 rgba(0,0,0,0.20)",
                }}
              >
                <Icon name="arrow-down-to-line" size="small" />
              </div>
            </button>
          }
        >
          <button
            type="button"
            aria-label={language.t("session.messages.jumpToLatest")}
            class="pointer-events-auto flex items-center justify-center w-8 h-7 px-2 py-1.5 rounded-lg border-none cursor-pointer text-v2-text-text-base backdrop-blur-[2px]"
            style={{
              background: "color-mix(in srgb, var(--v2-background-bg-base) 92%, transparent)",
              "box-shadow": "var(--v2-elevation-raised), 0px 2px 8px var(--v2-background-bg-base)",
            }}
            onClick={props.onResumeScroll}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M12.3333 8.66665L8 13L3.66667 8.66665M8 12.6667V2.83332"
                stroke="currentColor"
                stroke-linecap="square"
              />
            </svg>
          </button>
        </Show>
      </div>
      <ScrollView
        viewportRef={bindListRoot}
        thumbVisibility="none"
        onWheel={handleListWheel}
        onTouchStart={handleListTouchStart}
        onTouchMove={handleListTouchMove}
        onTouchEnd={handleListTouchEnd}
        onTouchCancel={handleListTouchEnd}
        onPointerDown={handleListPointerDown}
        onPointerMove={handleListPointerMove}
        onKeyDown={handleListKeyDown}
        onScroll={handleListScroll}
        onClick={props.onAutoScrollInteraction}
        class="relative min-w-0 w-full h-full no-scrollbar"
        style={{
          "--sticky-accordion-top": showHeader() ? "48px" : "0px",
          "mask-image": "linear-gradient(to bottom, transparent, black 24px, black calc(100% - 24px), transparent)",
          "-webkit-mask-image":
            "linear-gradient(to bottom, transparent, black 24px, black calc(100% - 24px), transparent)",
        }}
      >
        <Show when={showHeader()}>
          <div
            data-session-title
            classList={{
              "sticky top-0 z-30": true,
              "bg-transparent": true,
              "w-full": true,
              "pb-4": true,
              "pr-3": true,
              "pl-2.5": settings.general.newLayoutDesigns(),
              "pl-2 md:pl-4": !settings.general.newLayoutDesigns(),
              "md:max-w-3xl md:mx-auto": props.centered && !settings.general.newLayoutDesigns(),
            }}
          >
            <div class="h-12 w-full flex items-center justify-between gap-2">
              <div
                classList={{
                  "flex items-center gap-1 min-w-0 flex-1": true,
                  "pr-3": !settings.general.newLayoutDesigns(),
                }}
              >
                <div class="flex items-center min-w-0 flex-1 w-full">
                  <Show when={parentID()}>
                    <button
                      type="button"
                      data-slot="session-title-parent"
                      class="min-w-0 max-w-[40%] truncate pl-2 text-[13px] font-[530] leading-4 tracking-[-0.04px] text-v2-text-text-faint transition-colors hover:text-v2-text-text-muted"
                      onClick={navigateParent}
                    >
                      {parentTitle()}
                    </button>
                    <span
                      data-slot="session-title-separator"
                      class="-translate-y-[0.5px] pl-2 pr-1 text-[11px] font-medium text-v2-text-text-faint"
                      aria-hidden="true"
                    >
                      /
                    </span>
                  </Show>
                  <Show when={childTitle() || title.editing}>
                    <Show
                      when={title.editing}
                      fallback={
                        <h1
                          data-slot="session-title-child"
                          classList={{
                            "truncate text-[13px] font-[530] leading-4 tracking-[-0.04px] text-v2-text-text-base": true,
                            "w-fit rounded-[6px] px-2 py-1 hover:bg-v2-overlay-simple-overlay-hover":
                              settings.general.newLayoutDesigns(),
                            "grow-1 min-w-0": !settings.general.newLayoutDesigns(),
                          }}
                          onClick={openTitleEditor}
                        >
                          {childTitle()}
                        </h1>
                      }
                    >
                      <InlineInput
                        ref={(el) => {
                          titleRef = el
                        }}
                        data-slot="session-title-child"
                        value={title.draft}
                        disabled={titleMutation.isPending}
                        classList={{
                          "block text-[13px] font-[530] leading-4 tracking-[-0.04px] text-v2-text-text-base": true,
                          "w-full flex-1 grow-1 min-w-0 pl-1 -ml-1 rounded-[6px]": !settings.general.newLayoutDesigns(),
                          "field-sizing-content self-start rounded-[6px] px-2 py-1 ":
                            settings.general.newLayoutDesigns(),
                        }}
                        style={{
                          "--inline-input-shadow": settings.general.newLayoutDesigns()
                            ? "none"
                            : "var(--shadow-xs-border-select)",
                        }}
                        onInput={(event) => setTitle("draft", event.currentTarget.value)}
                        onKeyDown={(event) => {
                          event.stopPropagation()
                          if (event.key === "Enter") {
                            event.preventDefault()
                            void saveTitleEditor()
                            return
                          }
                          if (event.key === "Escape") {
                            event.preventDefault()
                            closeTitleEditor()
                          }
                        }}
                        onBlur={closeTitleEditor}
                      />
                    </Show>
                  </Show>
                </div>
              </div>
              <Show when={sessionID()} keyed>
                {(id) => (
                  <div
                    classList={{
                      "shrink-0 flex items-center": true,
                      "gap-2": settings.general.newLayoutDesigns(),
                      "gap-3": !settings.general.newLayoutDesigns(),
                    }}
                  >
                    <SessionContextUsage
                      placement="bottom"
                      buttonAppearance={settings.general.newLayoutDesigns() ? "v2" : "default"}
                    />
                    <Show when={!parentID()}>
                      <Show
                        when={settings.general.newLayoutDesigns()}
                        fallback={
                          <DropdownMenu
                            gutter={4}
                            placement="bottom-end"
                            open={title.menuOpen}
                            onOpenChange={(open) => {
                              setTitle("menuOpen", open)
                              if (open) return
                            }}
                          >
                            <DropdownMenu.Trigger
                              as={IconButton}
                              icon="dot-grid"
                              variant="ghost"
                              class="size-6 rounded-md data-[expanded]:bg-surface-base-active"
                              classList={{
                                "bg-surface-base-active": share.open || title.pendingShare,
                              }}
                              aria-label={language.t("common.moreOptions")}
                              aria-expanded={title.menuOpen || share.open || title.pendingShare}
                              ref={(el: HTMLButtonElement) => {
                                more = el
                              }}
                            />
                            <DropdownMenu.Portal>
                              <DropdownMenu.Content
                                style={{ "min-width": "104px" }}
                                onCloseAutoFocus={(event) => {
                                  if (title.pendingRename) {
                                    event.preventDefault()
                                    setTitle("pendingRename", false)
                                    openTitleEditor()
                                    return
                                  }
                                  if (title.pendingShare) {
                                    event.preventDefault()
                                    requestAnimationFrame(() => {
                                      setShare({ open: true, dismiss: null })
                                      setTitle("pendingShare", false)
                                    })
                                  }
                                }}
                              >
                                <DropdownMenu.Item
                                  onSelect={() => {
                                    setTitle("pendingRename", true)
                                    setTitle("menuOpen", false)
                                  }}
                                >
                                  <DropdownMenu.ItemLabel>{language.t("common.rename")}</DropdownMenu.ItemLabel>
                                </DropdownMenu.Item>
                                <Show when={shareEnabled()}>
                                  <DropdownMenu.Item
                                    onSelect={() => {
                                      setTitle({ pendingShare: true, menuOpen: false })
                                    }}
                                  >
                                    <DropdownMenu.ItemLabel>
                                      {language.t("session.share.action.share")}
                                    </DropdownMenu.ItemLabel>
                                  </DropdownMenu.Item>
                                </Show>
                                <DropdownMenu.Item onSelect={() => exportSession(id)}>
                                  <DropdownMenu.ItemLabel>{language.t("common.export")}</DropdownMenu.ItemLabel>
                                </DropdownMenu.Item>
                                <DropdownMenu.Item onSelect={() => void archiveSession(id)}>
                                  <DropdownMenu.ItemLabel>{language.t("common.archive")}</DropdownMenu.ItemLabel>
                                </DropdownMenu.Item>
                                <DropdownMenu.Separator />
                                <DropdownMenu.Item
                                  onSelect={() => dialog.show(() => <DialogDeleteSession sessionID={id} />)}
                                >
                                  <DropdownMenu.ItemLabel>{language.t("common.delete")}</DropdownMenu.ItemLabel>
                                </DropdownMenu.Item>
                              </DropdownMenu.Content>
                            </DropdownMenu.Portal>
                          </DropdownMenu>
                        }
                      >
                        <MenuV2
                          gutter={6}
                          placement="bottom-end"
                          open={title.menuOpen}
                          onOpenChange={(open) => {
                            setTitle("menuOpen", open)
                            if (open) return
                          }}
                        >
                          <MenuV2.Trigger
                            as={IconButtonV2}
                            icon={<IconV2 name="outline-dots" />}
                            variant="ghost-muted"
                            size="large"
                            state={share.open || title.pendingShare ? "pressed" : undefined}
                            aria-label={language.t("common.moreOptions")}
                            aria-expanded={title.menuOpen || share.open || title.pendingShare}
                            ref={(el: HTMLButtonElement) => {
                              more = el
                            }}
                          />
                          <MenuV2.Portal>
                            <MenuV2.Content
                              style={{ width: "120px", "min-width": "120px" }}
                              onCloseAutoFocus={(event) => {
                                if (title.pendingRename) {
                                  event.preventDefault()
                                  setTitle("pendingRename", false)
                                  openTitleEditor()
                                  return
                                }
                                if (title.pendingShare) {
                                  event.preventDefault()
                                  requestAnimationFrame(() => {
                                    setShare({ open: true, dismiss: null })
                                    setTitle("pendingShare", false)
                                  })
                                }
                              }}
                            >
                              <MenuV2.Item
                                onSelect={() => {
                                  setTitle("pendingRename", true)
                                  setTitle("menuOpen", false)
                                }}
                              >
                                {language.t("common.rename")}
                              </MenuV2.Item>
                              <Show when={shareEnabled()}>
                                <MenuV2.Item
                                  onSelect={() => {
                                    setTitle({ pendingShare: true, menuOpen: false })
                                  }}
                                >
                                  {language.t("session.share.action.share")}...
                                </MenuV2.Item>
                              </Show>
                              <MenuV2.Item onSelect={() => exportSession(id)}>
                                {language.t("common.export")}...
                              </MenuV2.Item>
                              <MenuV2.Item onSelect={() => void archiveSession(id)}>
                                {language.t("common.archive")}
                              </MenuV2.Item>
                              <MenuV2.Separator />
                              <MenuV2.Item onSelect={() => dialog.show(() => <DialogDeleteSession sessionID={id} />)}>
                                {language.t("common.delete")}...
                              </MenuV2.Item>
                            </MenuV2.Content>
                          </MenuV2.Portal>
                        </MenuV2>
                      </Show>

                      <KobaltePopover
                        open={share.open}
                        anchorRef={() => more}
                        placement="bottom-end"
                        gutter={settings.general.newLayoutDesigns() ? 6 : 4}
                        modal={false}
                        onOpenChange={(open) => {
                          if (open) setShare("dismiss", null)
                          setShare("open", open)
                        }}
                      >
                        <KobaltePopover.Portal>
                          <KobaltePopover.Content
                            data-component="popover-content"
                            classList={{
                              "flex w-80 max-w-none flex-col items-start gap-3 rounded-[10px] border-0 bg-v2-background-bg-layer-01 p-3 shadow-[var(--v2-elevation-floating)]":
                                settings.general.newLayoutDesigns(),
                            }}
                            style={{ "min-width": "320px" }}
                            onEscapeKeyDown={(event) => {
                              setShare({ dismiss: "escape", open: false })
                              event.preventDefault()
                              event.stopPropagation()
                            }}
                            onPointerDownOutside={() => {
                              setShare({ dismiss: "outside", open: false })
                            }}
                            onFocusOutside={() => {
                              setShare({ dismiss: "outside", open: false })
                            }}
                            onCloseAutoFocus={(event) => {
                              if (share.dismiss === "outside") event.preventDefault()
                              setShare("dismiss", null)
                            }}
                          >
                            <Show
                              when={settings.general.newLayoutDesigns()}
                              fallback={
                                <div class="flex flex-col p-3">
                                  <div class="flex flex-col gap-1">
                                    <div class="text-13-medium text-text-strong">
                                      {language.t("session.share.popover.title")}
                                    </div>
                                    <div class="text-12-regular text-text-weak">
                                      {shareUrl()
                                        ? language.t("session.share.popover.description.shared")
                                        : language.t("session.share.popover.description.unshared")}
                                    </div>
                                  </div>
                                  <div class="mt-3 flex flex-col gap-2">
                                    <Show
                                      when={shareUrl()}
                                      fallback={
                                        <Button
                                          size="large"
                                          variant="primary"
                                          class="w-full"
                                          onClick={shareSession}
                                          disabled={shareMutation.isPending}
                                        >
                                          {shareMutation.isPending
                                            ? language.t("session.share.action.publishing")
                                            : language.t("session.share.action.publish")}
                                        </Button>
                                      }
                                    >
                                      <div class="flex flex-col gap-2">
                                        <TextField
                                          value={shareUrl() ?? ""}
                                          readOnly
                                          copyable
                                          copyKind="link"
                                          tabIndex={-1}
                                          class="w-full"
                                        />
                                        <div class="grid grid-cols-2 gap-2">
                                          <Button
                                            size="large"
                                            variant="secondary"
                                            class="w-full shadow-none border border-border-weak-base"
                                            onClick={unshareSession}
                                            disabled={unshareMutation.isPending}
                                          >
                                            {unshareMutation.isPending
                                              ? language.t("session.share.action.unpublishing")
                                              : language.t("session.share.action.unpublish")}
                                          </Button>
                                          <Button
                                            size="large"
                                            variant="primary"
                                            class="w-full"
                                            onClick={viewShare}
                                            disabled={unshareMutation.isPending}
                                          >
                                            {language.t("session.share.action.view")}
                                          </Button>
                                        </div>
                                      </div>
                                    </Show>
                                  </div>
                                </div>
                              }
                            >
                              <div class="flex w-full flex-col gap-1.5 px-0.5 pt-0.5">
                                <div class="select-none text-[13px] font-[530] leading-none tracking-[-0.04px] text-v2-text-text-base [font-variation-settings:'slnt'_0]">
                                  {language.t("session.share.popover.title")}
                                </div>
                                <div class="select-none text-[13px] font-[440] leading-5 tracking-[-0.04px] text-v2-text-text-muted [font-variation-settings:'slnt'_0]">
                                  {shareUrl()
                                    ? language.t("session.share.popover.description.shared")
                                    : language.t("session.share.popover.description.unshared")}
                                </div>
                              </div>
                              <div class="flex w-full flex-col gap-2">
                                <Show
                                  when={shareUrl()}
                                  fallback={
                                    <ButtonV2
                                      variant="contrast"
                                      class="w-full"
                                      onClick={shareSession}
                                      disabled={shareMutation.isPending}
                                    >
                                      {shareMutation.isPending
                                        ? language.t("session.share.action.publishing")
                                        : language.t("session.share.action.publish")}
                                    </ButtonV2>
                                  }
                                >
                                  <div class="flex flex-col gap-2">
                                    <div
                                      class="flex h-8 w-full items-center gap-1.5 rounded-[6px] py-1 pl-2.5 pr-1.5 shadow-[var(--v2-elevation-button-neutral)]"
                                      style={{
                                        background:
                                          "linear-gradient(180deg, var(--v2-alpha-light-2) 0%, var(--v2-alpha-light-0) 100%), var(--v2-background-bg-button-neutral)",
                                      }}
                                    >
                                      <div
                                        class="min-w-0 flex-1 truncate select-text cursor-text text-[13px] font-[440] leading-5 tracking-[-0.04px] text-v2-text-text-base [font-variation-settings:'slnt'_0]"
                                        onClick={selectShareUrlText}
                                      >
                                        {shareUrl()}
                                      </div>
                                      <IconButtonV2
                                        type="button"
                                        size="small"
                                        variant="ghost-muted"
                                        icon={<IconV2 name="outline-copy" />}
                                        aria-label={language.t("session.share.copy.copyLink")}
                                        onClick={copyShareUrl}
                                      />
                                      <IconButtonV2
                                        type="button"
                                        size="small"
                                        variant="ghost-muted"
                                        icon={<IconV2 name="outline-square-arrow" />}
                                        aria-label={language.t("session.share.action.view")}
                                        onClick={viewShare}
                                        disabled={unshareMutation.isPending}
                                      />
                                    </div>
                                    <div class="flex w-full">
                                      <ButtonV2
                                        variant="outline"
                                        class="w-full"
                                        onClick={unshareSession}
                                        disabled={unshareMutation.isPending}
                                      >
                                        {unshareMutation.isPending
                                          ? language.t("session.share.action.unpublishing")
                                          : language.t("session.share.action.unpublish")}
                                      </ButtonV2>
                                    </div>
                                  </div>
                                </Show>
                              </div>
                            </Show>
                          </KobaltePopover.Content>
                        </KobaltePopover.Portal>
                      </KobaltePopover>
                    </Show>
                  </div>
                )}
              </Show>
            </div>
          </div>
        </Show>
        <div
          data-timeline-virtual-content
          ref={(element) => {
            virtualContent = element
            props.setContentRef(element)
          }}
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            position: "relative",
            width: "100%",
          }}
        >
          <For each={virtualRowKeys()}>{(rowKey) => <VirtualTimelineRow rowKey={rowKey} />}</For>
          <Show when={timelineRows().length > 0}>
            <div
              data-timeline-row="bottom-spacer"
              aria-hidden="true"
              class="h-16 absolute top-0 left-0 w-full"
              style={{ transform: `translateY(${virtualizer.getTotalSize() - 64}px)` }}
            />
          </Show>
        </div>
      </ScrollView>
    </div>
  )
}
