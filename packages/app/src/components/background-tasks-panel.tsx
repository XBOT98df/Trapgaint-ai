import { For, Show, createSignal, createMemo } from "solid-js"
import { useTabs } from "@/context/tabs"
import { Icon } from "@trapgaint-ai/ui/v2/icon"
import { IconButtonV2 } from "@trapgaint-ai/ui/v2/icon-button-v2"
import { TooltipV2 } from "@trapgaint-ai/ui/v2/tooltip-v2"
import { ServerConnection } from "@/context/server"
import { useGlobal } from "@/context/global"
import { useServer } from "@/context/server"
import { useSync } from "@/context/sync"
import { useParams } from "@solidjs/router"
import {
  projectActiveWorkflow,
  projectChildSessions,
  projectToolTasks,
  type TaskItem,
  type WorkflowData,
} from "./background-tasks-model"

const STORAGE_KEY = "trapgaint.layout.bgTasks.opened"

const initialOpened = () => {
  if (typeof window === "undefined") return false
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return saved === "true"
  } catch {
    return false
  }
}

const [opened, setOpenedInternal] = createSignal(initialOpened())
const [maximized, setMaximized] = createSignal(false)
const [expandedIds, setExpandedIds] = createSignal<Set<string>>(new Set())

const setOpened = (value: boolean) => {
  setOpenedInternal(value)
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(STORAGE_KEY, String(value))
  } catch {
    /* preference is not persisted this session */
  }
}

export function useBackgroundTasks() {
  return {
    opened,
    setOpened,
    toggle: () => setOpened(!opened()),
    maximized,
    setMaximized,
    toggleMaximized: () => setMaximized(!maximized()),
    expandedIds,
    toggleTaskExpanded: (id: string) => {
      setExpandedIds((prev) => {
        const next = new Set(prev)
        if (next.has(id)) {
          next.delete(id)
          return next
        }
        next.add(id)
        return next
      })
    },
    isTaskExpanded: (id: string) => expandedIds().has(id),
  }
}

function formatTokens(count: number): string {
  if (!count || count <= 0) return "0"
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(1)}M`
  }
  if (count >= 1_000) {
    const k = count / 1000
    return k >= 100 ? `${Math.round(k)}k` : `${k.toFixed(1)}k`
  }
  return String(count)
}

export function BackgroundTasksContent() {
  const global = useGlobal()
  const server = useServer()
  const params = useParams()
  const sync = useSync()
  const tabs = useTabs()
  const bgTasks = useBackgroundTasks()

  const [clearedIds, setClearedIds] = createSignal<Set<string>>(new Set())
  const [finishedExpanded, setFinishedExpanded] = createSignal(true)
  const [collapsedPhases, setCollapsedPhases] = createSignal<Set<string>>(new Set())
  const [isScrolled, setIsScrolled] = createSignal(false)

  const isPhaseExpanded = (name: string) => !collapsedPhases().has(name)
  const togglePhaseExpanded = (name: string) => {
    setCollapsedPhases((prev) => {
      const next = new Set(prev)
      if (next.has(name)) {
        next.delete(name)
        return next
      }
      next.add(name)
      return next
    })
  }

  const serverCtx = () => {
    const conn = server.current
    if (!conn) return undefined
    return global.ensureServerCtx(conn)
  }

  const activeSessionId = () => params.id

  const activeSessionIDs = createMemo(
    () =>
      new Set(
        Object.entries(sync().data.session_status).flatMap(([sessionID, status]) =>
          status?.type === "idle" ? [] : [sessionID],
        ),
      ),
  )

  const childSessionData = createMemo(() => {
    const parentID = activeSessionId()
    if (!parentID) return []
    const ids = new Set<string>()
    for (const message of sync().data.message[parentID] ?? []) {
      for (const part of sync().data.part[message.id] ?? []) {
        if (part.type !== "tool" || part.tool !== "task") continue
        if (!("metadata" in part.state)) continue
        const sessionID = part.state.metadata?.sessionId
        if (typeof sessionID === "string") ids.add(sessionID)
      }
    }
    for (const session of sync().data.session) {
      if (session.parentID === parentID) ids.add(session.id)
    }
    return [...ids].flatMap((sessionID) => {
      const session = sync().session.get(sessionID)
      return session?.parentID === parentID ? [session] : []
    })
  })

  const sessionParts = createMemo(() => {
    const sessionID = activeSessionId()
    if (!sessionID) return []

    const parts: Record<string, unknown>[] = []
    for (const message of sync().data.message[sessionID] ?? []) {
      for (const part of sync().data.part[message.id] ?? []) {
        parts.push(part as unknown as Record<string, unknown>)
      }
    }
    return parts
  })

  const toolTasks = createMemo<TaskItem[]>(() =>
    projectToolTasks(sessionParts(), activeSessionIDs(), activeSessionId()),
  )

  const referencedChildSessionIDs = createMemo(
    () => new Set(toolTasks().flatMap((task) => (task.childSessionId ? [task.childSessionId] : []))),
  )

  const childSessions = createMemo<TaskItem[]>(() =>
    projectChildSessions(childSessionData(), activeSessionIDs(), referencedChildSessionIDs()),
  )

  const workflowData = createMemo(() =>
    projectActiveWorkflow({
      parts: sessionParts(),
      children: childSessionData(),
      activeSessionIDs: activeSessionIDs(),
      ownerSessionID: activeSessionId(),
    }),
  )

  const workflowStopSessionIDs = createMemo(() => {
    const workflow = workflowData()
    if (!workflow) return []
    return workflow.phases.flatMap((phase) =>
      phase.agents.flatMap((agent) =>
        agent.status === "Running" && agent.sessionId && activeSessionIDs().has(agent.sessionId)
          ? [agent.sessionId]
          : [],
      ),
    )
  })

  const allTasks = createMemo<TaskItem[]>(() => {
    const combined = [...toolTasks(), ...childSessions()]
    return combined.sort((a, b) => (b.startTime ?? 0) - (a.startTime ?? 0))
  })

  const runningTasks = createMemo(() => allTasks().filter((task) => task.status === "Running"))

  const finishedTasks = createMemo(() => {
    const cleared = clearedIds()
    return allTasks().filter((task) => task.status !== "Running" && !cleared.has(task.id))
  })

  const finishedCountDisplay = () => allTasks().filter((task) => task.status !== "Running").length

  const clearFinished = () => {
    const next = new Set(clearedIds())
    for (const t of finishedTasks()) {
      next.add(t.id)
    }
    setClearedIds(next)
  }

  const handleStopWorkflow = async () => {
    const ctx = serverCtx()
    const sessions = workflowStopSessionIDs()
    if (!ctx || sessions.length === 0) return
    await Promise.all(sessions.map((sessionID) => ctx.sdk.api.session.interrupt({ sessionID }).catch(() => {})))
  }

  const handleStopTask = async (sessionID?: string) => {
    const ctx = serverCtx()
    if (!sessionID || !ctx || !activeSessionIDs().has(sessionID)) return
    await ctx.sdk.api.session.interrupt({ sessionID }).catch(() => {})
  }

  const openAgentTranscript = (sessionId?: string) => {
    if (!sessionId || !server.current) return
    tabs.addSessionTab({
      sessionId,
      server: ServerConnection.key(server.current),
    })
  }

  return (
    <div class="relative flex flex-col size-full overflow-hidden select-none bg-background-base">
      <div
        class="pointer-events-none absolute top-0 inset-x-0 h-3.5 z-20 transition-opacity duration-150"
        style={{
          background: "linear-gradient(to bottom, var(--v2-background-bg-base, var(--background-base)), transparent)",
        }}
        classList={{
          "opacity-40": isScrolled(),
          "opacity-0": !isScrolled(),
        }}
      />
      <div
        class="flex-1 overflow-y-auto no-scrollbar px-3.5 pt-3 pb-4 flex flex-col gap-2.5 transition-[mask-image]"
        classList={{
          "scroll-fade-top": isScrolled(),
        }}
        onScroll={(e) => {
          setIsScrolled(e.currentTarget.scrollTop > 4)
        }}
      >
        {/* Running workflow and task cards */}
        <div class="text-[13px] text-[var(--v2-text-text-base,white)] font-normal px-0.5 pt-0.5 select-none">Running</div>

        {/* 1. Workflow Card */}
        <Show when={workflowData()}>
          {(workflow) => (
            <WorkflowCard
              workflow={workflow()}
              isPhaseExpanded={isPhaseExpanded}
              togglePhaseExpanded={togglePhaseExpanded}
              onStop={workflowStopSessionIDs().length > 0 ? handleStopWorkflow : undefined}
              onOpenAgent={openAgentTranscript}
            />
          )}
        </Show>

        {/* 2. Running Bash / Subagent Tasks */}
        <For each={runningTasks()}>
          {(task) => (
            <TaskCard task={task} onStop={task.stopSessionId ? () => handleStopTask(task.stopSessionId) : undefined} />
          )}
        </For>

        {/* Finished section */}
        <div class="flex items-center justify-between px-0.5 pt-2 pb-0.5 text-[13px] text-[var(--v2-text-text-base,white)] flex-shrink-0 select-none">
          <button
            type="button"
            onClick={() => setFinishedExpanded(!finishedExpanded())}
            class="flex items-center gap-1.5 text-[var(--v2-text-text-base,white)] hover:opacity-80 transition-colors font-normal"
          >
            <span>Finished {finishedCountDisplay()}</span>
            <svg
              class="size-3 transition-transform duration-150 text-[var(--v2-text-text-base,white)]"
              classList={{ "-rotate-90": !finishedExpanded() }}
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M2.5 4.5L6 8L9.5 4.5" />
            </svg>
          </button>
          <Show when={finishedTasks().length > 0}>
            <button
              type="button"
              onClick={clearFinished}
              class="text-[var(--v2-text-text-muted,#a1a1aa)] hover:text-[var(--v2-text-text-base,white)] transition-colors font-normal"
            >
              Clear
            </button>
          </Show>
        </div>

        {/* Finished Tasks List */}
        <Show when={finishedExpanded()}>
          <div class="flex flex-col gap-2">
            <For each={finishedTasks()}>{(task) => <TaskCard task={task} />}</For>
          </div>
        </Show>

        {/* Empty state when everything cleared */}
        <Show when={finishedTasks().length === 0 && runningTasks().length === 0 && !workflowData()}>
          <div class="flex-1 flex flex-col items-center justify-center text-center p-6 select-none my-auto">
            <span class="text-[13px] text-[#71717a]">No background tasks</span>
          </div>
        </Show>
      </div>
    </div>
  )
}

function WorkflowCard(props: {
  workflow: WorkflowData
  isPhaseExpanded: (name: string) => boolean
  togglePhaseExpanded: (name: string) => void
  onStop?: () => void
  onOpenAgent: (sessionId?: string) => void
}) {
  return (
    <div
      class="rounded-xl bg-[var(--v2-background-bg-layer-01,#0A0A0A)] p-3.5 flex flex-col transition-colors select-text"
      style={{
        border: "0.5px solid var(--v2-border-border-muted, rgba(255, 255, 255, 0.08))",
      }}
    >
      {/* Header: Title + Stop Button */}
      <div class="flex items-start justify-between gap-3">
        <span class="text-[15px] font-medium text-[var(--v2-text-text-base,white)] leading-snug break-words flex-1 min-w-0">
          {props.workflow.title}
        </span>
        <Show when={props.onStop}>
          <TooltipV2 value="Stop workflow" placement="left">
            <button
              type="button"
              onClick={() => props.onStop?.()}
              aria-label="Stop workflow"
              class="size-6 rounded-[5px] bg-[var(--v2-overlay-simple-overlay-hover,rgba(255,255,255,0.06))] hover:bg-[var(--v2-overlay-simple-overlay-pressed,rgba(255,255,255,0.12))] flex items-center justify-center text-[var(--v2-icon-icon-muted,#a1a1aa)] hover:text-[var(--v2-icon-icon-base,white)] transition-colors flex-shrink-0"
              style={{
                border: "0.5px solid var(--v2-border-border-muted, rgba(255, 255, 255, 0.12))",
              }}
            >
              <svg class="size-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="2" y="2" width="8" height="8" rx="1.5" />
              </svg>
            </button>
          </TooltipV2>
        </Show>
      </div>

      {/* Workflow metadata */}
      <div class="flex items-center gap-3 text-[13px] text-[var(--v2-text-text-muted,#a1a1aa)] mt-2 font-normal">
        <span>Workflow</span>
        <span>{props.workflow.duration}</span>
      </div>

      {/* Workflow totals */}
      <div class="flex items-center gap-3 text-[13px] text-[var(--v2-text-text-muted,#a1a1aa)] mt-0.5 font-normal">
        <span>{props.workflow.agentCount} agents</span>
        <span>{formatTokens(props.workflow.tokenCount)} tokens</span>
      </div>

      {/* Row 4: Description */}
      <Show when={props.workflow.description}>
        <p class="text-[13px] text-[var(--v2-text-text-base,white)] leading-relaxed mt-3.5 break-words font-normal">
          {props.workflow.description}
        </p>
      </Show>

      {/* Section: Phases */}
      <div class="mt-4 mb-2">
        <span class="text-[14px] font-medium text-[var(--v2-text-text-base,white)]">Phases</span>
      </div>

      {/* Phases List */}
      <div class="flex flex-col gap-2">
        <For each={props.workflow.phases}>
          {(phase) => {
            const expanded = () => props.isPhaseExpanded(phase.name)
            return (
              <div
                class="rounded-lg bg-[var(--v2-background-bg-base,rgba(0,0,0,0.2))] p-3 flex flex-col gap-1.5 transition-colors"
                style={{
                  border: "0.5px solid var(--v2-border-border-muted, rgba(255, 255, 255, 0.06))",
                }}
              >
                {/* Phase Header: Name + Ratio + Chevron */}
                <div
                  class="flex items-center justify-between cursor-pointer select-none"
                  onClick={() => props.togglePhaseExpanded(phase.name)}
                >
                  <span class="text-[14px] font-medium text-[var(--v2-text-text-base,white)]">{phase.name}</span>
                  <div class="flex items-center gap-2 text-[13px] text-[var(--v2-text-text-muted,#a1a1aa)]">
                    <span>
                      {phase.completedCount}/{phase.totalCount}
                    </span>
                    <svg
                      class="size-3.5 transition-transform duration-150 text-[#71717a]"
                      classList={{ "-rotate-90": !expanded() }}
                      viewBox="0 0 12 12"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.75"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path d="M2.5 4.5L6 8L9.5 4.5" />
                    </svg>
                  </div>
                </div>

                {/* Progress Pills Row */}
                <div class="flex items-center gap-1.5 mt-0.5">
                  <For each={phase.pills}>
                    {(pill) => (
                      <div
                        class="h-[4px] w-[13px] rounded-full transition-all"
                        classList={{
                          "bg-[#71717a]": pill.status === "Completed",
                          "bg-[#3b82f6]": pill.status === "Running",
                          "rounded-[1px] border border-[#52525b] bg-transparent": pill.status === "Pending",
                          "bg-[#ef4444]": pill.status === "Failed",
                        }}
                      />
                    )}
                  </For>
                </div>

                {/* Table: Agent | Model | Tokens | Time */}
                <Show when={expanded()}>
                  <div class="mt-2.5 flex flex-col">
                    {/* Header */}
                    <div class="flex items-center text-[12px] text-[#71717a] font-normal px-1 pb-1">
                      <div class="flex-1 min-w-0">Model</div>
                      <div class="w-[70px] shrink-0 text-right">Tokens</div>
                      <div class="w-[75px] shrink-0 text-right">Time</div>
                    </div>

                    {/* Rows */}
                    <For each={phase.agents}>
                      {(agent) => (
                        <div
                          class="flex items-center text-[13px] px-1 py-1.5 rounded-md hover:bg-white/[0.04] transition-colors cursor-pointer select-none"
                          onClick={() => props.onOpenAgent(agent.sessionId)}
                        >
                          {/* Model Column */}
                          <div class="flex-1 min-w-0 text-left text-[#e4e4e7] truncate font-normal">{agent.model}</div>

                          {/* Tokens Column */}
                          <div class="w-[70px] shrink-0 text-right text-[#a1a1aa] font-normal">
                            {formatTokens(agent.tokens)}
                          </div>

                          {/* Time Column */}
                          <div class="w-[75px] shrink-0 text-right text-[#a1a1aa] font-normal">
                            {agent.duration ?? "—"}
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            )
          }}
        </For>
      </div>
    </div>
  )
}

function ShellCommandCode(props: { code: string }) {
  const tokens = createMemo(() => {
    const raw = props.code
    const parts = raw.split(/([ \t\n]+|"[^"]*"|'[^']*'|>>|>|<|2>&1|;|&&|\|\||\|)/g).filter(Boolean)
    return parts.map((part) => {
      if (/^[ \t\n]+$/.test(part)) {
        return { text: part, color: "", hex: "" }
      }
      if (part.startsWith('"') || part.startsWith("'")) {
        return { text: part, color: "text-[#4fc950]", hex: "#4fc950" }
      }
      if (part.startsWith("$") || part.includes("$")) {
        return { text: part, color: "text-[#ffa657]", hex: "#ffa657" }
      }
      if (/^(>|>>|<|2>&1|;|&&|\|\||\|)$/.test(part)) {
        return { text: part, color: "text-[#ff7b72]", hex: "#ff7b72" }
      }
      if (part.startsWith("-")) {
        return { text: part, color: "text-[#38bdf8]", hex: "#38bdf8" }
      }
      if (/^(\.\/|[a-zA-Z0-9_\-\.\/]+)$/.test(part)) {
        return { text: part, color: "text-[#38bdf8]", hex: "#38bdf8" }
      }
      return { text: part, color: "", hex: "" }
    })
  })

  return (
    <For each={tokens()}>
      {(token) => (
        <span class={token.color || undefined} style={{ color: token.hex || (token.color ? undefined : "inherit") }}>
          {token.text}
        </span>
      )}
    </For>
  )
}

function TaskCard(props: { task: TaskItem; onStop?: () => void }) {
  const tabs = useTabs()
  const server = useServer()
  const bgTasks = useBackgroundTasks()
  const [copied, setCopied] = createSignal(false)

  const isExpanded = () => bgTasks.isTaskExpanded(props.task.id)

  const copyText = (text?: string) => {
    if (!text) return
    void navigator.clipboard?.writeText(text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const viewTranscript = (e: MouseEvent) => {
    e.stopPropagation()
    if (!props.task.childSessionId || !server.current) return
    tabs.addSessionTab({
      sessionId: props.task.childSessionId,
      server: ServerConnection.key(server.current),
    })
  }

  return (
    <div
      class="flex flex-col rounded-xl bg-[var(--v2-background-bg-layer-01,#0A0A0A)] hover:bg-[var(--v2-background-bg-layer-02,#141414)] px-3.5 py-3 transition-colors duration-150 cursor-pointer select-text"
      style={{
        border: "0.5px solid var(--v2-border-border-muted, rgba(255, 255, 255, 0.08))",
      }}
      onClick={() => bgTasks.toggleTaskExpanded(props.task.id)}
    >
      {/* Title on left, Stop button on right for running tasks */}
      <div class="flex items-start justify-between gap-3">
        <span class="text-[13px] leading-[1.35] font-normal break-words flex-1 min-w-0 text-[var(--v2-text-text-base,white)]">
          {props.task.title}
        </span>
        <Show when={props.task.status === "Running" && props.onStop}>
          <TooltipV2 value="Stop task" placement="left">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                props.onStop?.()
              }}
              aria-label="Stop task"
              class="size-6 rounded-[5px] bg-[var(--v2-overlay-simple-overlay-hover,rgba(255,255,255,0.06))] hover:bg-[var(--v2-overlay-simple-overlay-pressed,rgba(255,255,255,0.12))] flex items-center justify-center text-[var(--v2-icon-icon-muted,#a1a1aa)] hover:text-[var(--v2-icon-icon-base,white)] transition-colors flex-shrink-0"
              style={{
                border: "0.5px solid var(--v2-border-border-muted, rgba(255, 255, 255, 0.12))",
              }}
            >
              <svg class="size-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="2" y="2" width="8" height="8" rx="1.5" />
              </svg>
            </button>
          </TooltipV2>
        </Show>
      </div>

      {/* Task metadata */}
      <div class="mt-1.5 flex items-center gap-3 text-[12px] text-[var(--v2-text-text-muted,#a1a1aa)] font-normal">
        <span>{props.task.type}</span>
        <Show when={props.task.status === "Completed"}>
          <span>Completed</span>
        </Show>
        <Show when={props.task.status === "Running"}>
          <span>{props.task.duration ?? "—"}</span>
        </Show>
        <Show when={props.task.status === "Stopped"}>
          <span>Stopped</span>
        </Show>
        <Show when={props.task.status === "Failed"}>
          <span class="text-[#f87171]">Failed</span>
        </Show>
        <Show when={props.task.status === "Pending"}>
          <span>Pending</span>
        </Show>
      </div>

      {/* Expandable Details: bash output / command */}
      <Show when={isExpanded()}>
        <div class="mt-2.5 flex flex-col gap-2 cursor-auto" onClick={(e) => e.stopPropagation()}>
          <div data-component="bash-output" dir="ltr">
            <div data-slot="bash-copy">
              <TooltipV2 value={copied() ? "Copied" : "Copy"} placement="top">
                <IconButtonV2
                  icon={<Icon name={copied() ? "check" : "outline-copy"} size="small" />}
                  size="normal"
                  variant="ghost-muted"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => copyText(props.task.output ?? props.task.command)}
                  aria-label={copied() ? "Copied" : "Copy"}
                />
              </TooltipV2>
            </div>

            <Show when={props.task.command}>
              <div data-slot="bash-command">
                <span data-slot="bash-prompt" aria-hidden="true">
                  $
                </span>
                <code data-slot="bash-code">
                  <ShellCommandCode code={props.task.command!} />
                </code>
              </div>
            </Show>

            <Show when={props.task.output}>
              <div data-slot="bash-scroll" data-scrollable tabIndex={0}>
                <pre data-slot="bash-pre">
                  <code>{props.task.output}</code>
                </pre>
              </div>
            </Show>

            <Show when={!props.task.output && props.task.status !== "Running"}>
              <div data-slot="bash-empty">No output</div>
            </Show>
          </div>

          <Show when={props.task.isChildSession}>
            <div class="flex justify-end pt-1">
              <button
                type="button"
                onClick={viewTranscript}
                class="text-[12px] text-[#58a6ff] hover:text-[#79c0ff] font-medium transition-colors"
              >
                View transcript →
              </button>
            </div>
          </Show>
        </div>
      </Show>
    </div>
  )
}
