export type TaskStatus = "Completed" | "Running" | "Failed" | "Pending" | "Stopped"

export type TaskItem = {
  id: string
  title: string
  command?: string
  type: string
  status: TaskStatus
  output?: string
  startTime?: number
  duration?: string
  isChildSession?: boolean
  childSessionId?: string
  stopSessionId?: string
}

export type WorkflowAgent = {
  id: string
  name: string
  model: string
  tokens: number
  duration?: string
  status: Exclude<TaskStatus, "Stopped">
  sessionId?: string
}

export type WorkflowPhase = {
  name: string
  agents: WorkflowAgent[]
  pills: { status: WorkflowAgent["status"] }[]
  completedCount: number
  totalCount: number
}

export type WorkflowData = {
  title: string
  duration: string
  agentCount: number
  tokenCount: number
  description?: string
  phases: WorkflowPhase[]
}

type Session = {
  id: string
  parentID?: string
  title: string
  agent?: string
  model?: unknown
  tokens?: { input?: number; output?: number; reasoning?: number }
  time: { created: number | string; updated: number | string }
}

type ToolPart = {
  id?: unknown
  callID?: unknown
  type?: unknown
  tool?: unknown
  state?: unknown
}

function timestamp(value: number | string) {
  return typeof value === "number" ? value : new Date(value).getTime()
}

export function formatDuration(start?: number, end?: number): string | undefined {
  if (start === undefined || !Number.isFinite(start)) return undefined
  const diff = Math.max(0, (end ?? Date.now()) - start)
  const totalSecs = Math.floor(diff / 1000)
  const hours = Math.floor(totalSecs / 3600)
  const mins = Math.floor((totalSecs % 3600) / 60)
  const secs = totalSecs % 60
  if (hours > 0) return `${hours}h ${mins}m`
  if (mins > 0) return `${mins}m ${secs}s`
  return `${secs}s`
}

export function formatModel(model: unknown): string {
  if (typeof model === "string") return model
  if (typeof model !== "object" || model === null) return "Unknown"
  const value = model as { id?: unknown; modelID?: unknown; providerID?: unknown }
  const id = typeof value.id === "string" ? value.id : typeof value.modelID === "string" ? value.modelID : undefined
  if (!id) return "Unknown"
  return typeof value.providerID === "string" ? `${value.providerID}/${id}` : id
}

function stateOf(value: unknown) {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
}

function metadataOf(state: Record<string, unknown>) {
  return stateOf(state.metadata)
}

export function projectToolTasks(
  parts: Iterable<ToolPart>,
  activeSessionIDs: ReadonlySet<string>,
  ownerSessionID?: string,
): TaskItem[] {
  const items: TaskItem[] = []
  for (const part of parts) {
    if (part.type !== "tool") continue
    const tool = String(part.tool ?? "").toLowerCase()
    const isBash = tool === "bash" || tool === "shell"
    const isTask = tool === "task"
    if (!isBash && !isTask) continue

    const state = stateOf(part.state)
    const metadata = metadataOf(state)
    const statusRaw = String(state.status ?? "").toLowerCase()
    const childSessionId = isTask && typeof metadata.sessionId === "string" ? metadata.sessionId : undefined
    const running =
      statusRaw === "running" &&
      (isBash
        ? ownerSessionID !== undefined && activeSessionIDs.has(ownerSessionID)
        : !!childSessionId && activeSessionIDs.has(childSessionId))
    const status: TaskStatus =
      statusRaw === "completed"
        ? "Completed"
        : running
          ? "Running"
          : statusRaw === "running"
            ? "Stopped"
            : statusRaw === "stopped" || statusRaw === "cancelled" || statusRaw === "aborted"
              ? "Stopped"
              : statusRaw === "error" || statusRaw === "failed"
                ? "Failed"
                : "Pending"
    const input = stateOf(state.input)
    const description =
      typeof input.description === "string" && input.description.trim() ? input.description.trim() : undefined
    const command = typeof input.command === "string" ? input.command : undefined
    const title = typeof state.title === "string" && state.title ? state.title : undefined
    const output =
      typeof state.output === "string" ? state.output : typeof state.error === "string" ? state.error : undefined
    const time = stateOf(state.time)
    const start = typeof time.start === "number" ? time.start : undefined
    const end = typeof time.end === "number" ? time.end : undefined

    items.push({
      id: String(part.id ?? part.callID ?? `${tool}-${items.length}`),
      title: description ?? title ?? command ?? (isBash ? "Bash command" : "Background task"),
      command,
      type: isBash ? "Bash" : "Task",
      status,
      output,
      startTime: start,
      duration: formatDuration(start, end),
      ...(childSessionId ? { childSessionId, stopSessionId: running ? childSessionId : undefined } : {}),
    })
  }
  return items
}

export function projectChildSessions(
  sessions: readonly Session[],
  activeSessionIDs: ReadonlySet<string>,
  excludedSessionIDs: ReadonlySet<string> = new Set(),
): TaskItem[] {
  return sessions
    .filter((session) => !excludedSessionIDs.has(session.id))
    .map((session) => {
      const created = timestamp(session.time.created)
      const updated = timestamp(session.time.updated)
      const running = activeSessionIDs.has(session.id)
      return {
        id: session.id,
        title: session.title || "Background Task",
        type: session.agent ? session.agent.charAt(0).toUpperCase() + session.agent.slice(1) : "Subagent",
        status: running ? "Running" : "Completed",
        startTime: created,
        duration: formatDuration(created, running ? undefined : updated),
        isChildSession: true,
        childSessionId: session.id,
        stopSessionId: running ? session.id : undefined,
      }
    })
}

export function projectActiveWorkflow(input: {
  parts: readonly ToolPart[]
  children: readonly Session[]
  activeSessionIDs: ReadonlySet<string>
  ownerSessionID?: string
}): WorkflowData | undefined {
  if (!input.ownerSessionID || !input.activeSessionIDs.has(input.ownerSessionID)) return undefined
  const part = input.parts.findLast((candidate) => {
    if (candidate.type !== "tool" || String(candidate.tool ?? "").toLowerCase() !== "workflow") return false
    const state = stateOf(candidate.state)
    const status = String(state.status ?? "").toLowerCase()
    return status === "pending" || status === "running"
  })
  return projectWorkflow({ part, children: input.children, activeSessionIDs: input.activeSessionIDs })
}

export function projectWorkflow(input: {
  part?: ToolPart
  children: readonly Session[]
  activeSessionIDs: ReadonlySet<string>
}): WorkflowData | undefined {
  const part = input.part
  if (!part || part.type !== "tool" || String(part.tool ?? "").toLowerCase() !== "workflow") return undefined
  const state = stateOf(part.state)
  const status = String(state.status ?? "").toLowerCase()
  if (status !== "pending" && status !== "running") return undefined
  const metadata = metadataOf(state)
  const agentsRaw = Array.isArray(metadata.agents) ? metadata.agents : []
  const childrenByTitle = new Map<string, Session[]>()
  for (const child of input.children) {
    const title = child.title.replace(/ \(@.* subagent\)$/, "")
    childrenByTitle.set(title, [...(childrenByTitle.get(title) ?? []), child])
  }
  const phases = new Map<string, WorkflowAgent[]>()
  let totalTokens = 0

  for (let index = 0; index < agentsRaw.length; index++) {
    const raw = stateOf(agentsRaw[index])
    const label = typeof raw.label === "string" ? raw.label : `Agent ${index + 1}`
    const matchingChildren = childrenByTitle.get(label)
    const child = matchingChildren?.shift()
    const rawState = String(raw.state ?? "")
    const agentStatus: WorkflowAgent["status"] =
      rawState === "done" || rawState === "cached"
        ? "Completed"
        : rawState === "failed"
          ? "Failed"
          : rawState === "running" && child && input.activeSessionIDs.has(child.id)
            ? "Running"
            : rawState === "running"
              ? "Pending"
              : "Pending"
    const tokens = child ? (child.tokens?.input ?? 0) + (child.tokens?.output ?? 0) + (child.tokens?.reasoning ?? 0) : 0
    totalTokens += tokens
    const created = child ? timestamp(child.time.created) : undefined
    const updated = child ? timestamp(child.time.updated) : undefined
    const phase = typeof raw.phase === "string" && raw.phase ? raw.phase : "Agents"
    const agent: WorkflowAgent = {
      id: child?.id ?? `${String(part.id ?? part.callID ?? "workflow")}-${index}`,
      name: label,
      model: formatModel(child?.model),
      tokens,
      duration:
        child && created !== undefined
          ? formatDuration(created, agentStatus === "Running" ? undefined : updated)
          : undefined,
      status: agentStatus,
      sessionId: child?.id,
    }
    phases.set(phase, [...(phases.get(phase) ?? []), agent])
  }

  const time = stateOf(state.time)
  const start = typeof time.start === "number" ? time.start : undefined
  const phaseItems = [...phases].map(([name, agents]) => ({
    name,
    agents,
    pills: agents.map((agent) => ({ status: agent.status })),
    completedCount: agents.filter((agent) => agent.status === "Completed").length,
    totalCount: agents.length,
  }))
  const workflowName = typeof metadata.name === "string" && metadata.name ? metadata.name : undefined
  const title = typeof state.title === "string" && state.title ? state.title : workflowName
  if (!title) return undefined
  return {
    title,
    duration: formatDuration(start) ?? "—",
    agentCount: agentsRaw.length,
    tokenCount: totalTokens,
    phases: phaseItems,
  }
}
