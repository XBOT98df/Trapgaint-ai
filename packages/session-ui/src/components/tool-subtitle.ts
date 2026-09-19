import type { UiI18n } from "@trapgaint-ai/ui/context/i18n"

/**
 * What a tool row says about itself before it is opened. Every one of these turns a
 * call's arguments and whatever the tool reported back into the one phrase that makes
 * the row worth reading, and each returns `undefined` rather than a placeholder when
 * there is nothing to say — an empty subtitle is a row that shows only its verb, which
 * is what a still-running call should look like.
 */

/** Where a search ran, short enough to share the row with the pattern: the last
 *  couple of path segments, and nothing at all for the project root. */
export function searchScope(path: unknown) {
  if (typeof path !== "string") return undefined
  const parts = path
    .trim()
    .split(/[/\\]/)
    .filter((part) => part && part !== ".")
  const scope = parts.slice(-2).join("/")
  return scope || undefined
}

/** "shimmer in packages/ui" — a search reads as what it looked for and where,
 *  the way codex writes it. The path alone stands in when a glob had no pattern. */
export function searchSubtitle(pattern: unknown, path: unknown, i18n: UiI18n) {
  const query = typeof pattern === "string" && pattern.trim() ? pattern : undefined
  const scope = searchScope(path)
  if (query && scope) return i18n.t("ui.messagePart.search.in", { pattern: query, path: scope })
  return query ?? scope
}

/** Token counts are read as magnitudes, not as exact figures: "118k left" tells a
 *  reader what "118,432 left" does, in a third of the row. */
export function compactTokens(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined
  if (value < 1000) return String(Math.round(value))
  if (value < 1_000_000) {
    const thousands = value / 1000
    return `${thousands < 10 ? Math.round(thousands * 10) / 10 : Math.round(thousands)}k`
  }
  return `${Math.round((value / 1_000_000) * 10) / 10}M`
}

/** Seconds the way the sleep tool writes them, so the row and the body agree. */
export function formatSeconds(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined
  if (value < 60) return `${Math.round(value * 10) / 10}s`
  const minutes = Math.floor(value / 60)
  const rest = Math.round(value - minutes * 60)
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

/** How long a session has been running, in the same words the time tool uses for it:
 *  "45s", "12m", "2h 14m", "3d 4h". Coarse on purpose — nobody reads the seconds of a
 *  two-day session, and `formatSeconds` would answer that one in minutes. */
export function formatElapsed(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined
  const seconds = Math.round(value / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const restMinutes = minutes - hours * 60
  if (hours < 24) return restMinutes ? `${hours}h ${restMinutes}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  const restHours = hours - days * 24
  return restHours ? `${days}d ${restHours}h` : `${days}d`
}

/** How much room is left, which is the only thing anyone opens a budget row to learn.
 *  A model with no published window has no percentage to report, so it says so. */
export function contextSubtitle(metadata: Record<string, unknown> | undefined, i18n: UiI18n) {
  const usable = metadata?.["usable"]
  if (typeof usable !== "number" || usable <= 0) return i18n.t("ui.tool.context.unknown")
  const remaining = compactTokens(metadata?.["remaining"])
  const percent = metadata?.["usedPercent"]
  if (remaining === undefined || typeof percent !== "number") return undefined
  return i18n.t("ui.tool.context.subtitle", { percent, remaining })
}

/** A wait says what it was for when it was told, and how long it actually lasted
 *  otherwise — an interrupted wait reports the time it really spent, since the model's
 *  next step saw a shorter delay than it asked for. */
export function sleepSubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
  i18n: UiI18n,
) {
  const reason = input?.["reason"]
  if (typeof reason === "string" && reason.trim()) return reason
  const waited = formatSeconds(metadata?.["waited"])
  const requested = formatSeconds(input?.["seconds"])
  if (metadata?.["aborted"] === true && waited) return i18n.t("ui.tool.sleep.interrupted", { duration: waited })
  const duration = waited && metadata?.["waited"] !== 0 ? waited : requested
  return duration ? i18n.t("ui.tool.sleep.waited", { duration }) : undefined
}

/** The clock itself, in the zone the call asked about — the one thing a time row is
 *  read for, so it sits in the trigger and the body is only the rest of the reading.
 *  Formatted from the reported instant rather than from "now", because a transcript
 *  reopened tomorrow has to still show the time the call actually returned. */
export function currentTimeSubtitle(metadata: Record<string, unknown> | undefined) {
  const iso = metadata?.["iso"]
  if (typeof iso !== "string") return undefined
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return undefined
  const zone = metadata?.["requested"] ?? metadata?.["timezone"]
  try {
    return at.toLocaleString("en-US", {
      timeZone: typeof zone === "string" && zone ? zone : undefined,
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    })
  } catch {
    return iso
  }
}

/** The command, or — when the call was talking to a session it already had — the id of
 *  the session it talked to, because that is what identifies which shell answered. */
export function unifiedExecSubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
) {
  const command = metadata?.["command"] ?? input?.["command"]
  if (typeof command === "string" && command.trim()) return command
  const id = metadata?.["sessionID"] ?? input?.["sessionID"]
  if (typeof id === "string" && id) return id
  return undefined
}

/** "definition tool/lsp.ts" — the operation and the file it asked about. */
export function lspSubtitle(input: Record<string, unknown> | undefined) {
  const operation = typeof input?.["operation"] === "string" ? (input["operation"] as string) : undefined
  const query = typeof input?.["query"] === "string" ? (input["query"] as string) : undefined
  const scope = searchScope(input?.["filePath"]) ?? query
  if (operation && scope) return `${operation} ${scope}`
  return operation ?? scope
}

/** A script is summarised by the calls it made, since the code itself is the body. */
export function executeSubtitle(metadata: Record<string, unknown> | undefined, i18n: UiI18n) {
  const calls = metadata?.["toolCalls"]
  if (!Array.isArray(calls) || calls.length === 0) return undefined
  return i18n.t(calls.length === 1 ? "ui.tool.execute.calls.one" : "ui.tool.execute.calls.other", {
    count: calls.length,
  })
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined
}

function count(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** "120–279" — the lines a read actually landed on, the way Claude Code labels a
 *  partial read. What the tool served wins over what was asked for, and a read
 *  that took the whole file says nothing at all, since the row already names it. */
export function readRange(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
  i18n: UiI18n,
) {
  const display = metadata?.["display"] as Record<string, unknown> | undefined
  if (display?.["type"] === "file") {
    const start = count(display["lineStart"])
    const end = count(display["lineEnd"])
    const total = count(display["totalLines"])
    if (start === undefined || end === undefined) return undefined
    if (start <= 1 && total !== undefined && end >= total) return undefined
    return `${start}–${end}`
  }
  // Until the call comes back, the arguments are all there is to go on.
  const offset = count(input?.["offset"])
  const limit = count(input?.["limit"])
  if (offset === undefined && limit === undefined) return undefined
  const start = offset === undefined || offset < 1 ? 1 : offset
  if (limit === undefined) return i18n.t("ui.tool.read.fromLine", { start })
  return `${start}–${start + limit - 1}`
}

/** "processor.ts (120–279)" — the file a read opened, with the lines beside it when
 *  it only took a slice. A collapsed run of reads over one file lists every slice
 *  it took, which is the only thing the closed row can still say. */
export function readSubtitle(file: unknown, ranges: (string | undefined)[]) {
  const name = text(file)
  if (!name) return ""
  const list = ranges.filter((range): range is string => !!range)
  return list.length > 0 ? `${name} (${list.join(", ")})` : name
}

/** Whether plan mode was actually entered, which is the whole content of the row —
 *  the user can decline, and a declined call has to not look like an accepted one. */
export function planEnterSubtitle(metadata: Record<string, unknown> | undefined, i18n: UiI18n) {
  if (metadata?.["accepted"] === true) return i18n.t("ui.tool.planEnter.accepted")
  if (metadata?.["accepted"] === false) return text(metadata?.["reason"]) ?? i18n.t("ui.tool.planEnter.declined")
  return undefined
}

/** "12 on weather, github" — how many documents there are and who publishes them,
 *  since a catalog with nothing in it is the answer people most need to see. */
export function mcpResourcesSubtitle(metadata: Record<string, unknown> | undefined, i18n: UiI18n) {
  const servers = metadata?.["servers"]
  const total = (count(metadata?.["resources"]) ?? 0) + (count(metadata?.["templates"]) ?? 0)
  if (!Array.isArray(servers) || servers.length === 0) return undefined
  if (total === 0) return i18n.t("ui.tool.mcpResources.none")
  return i18n.t("ui.tool.mcpResources.count", {
    count: total,
    servers: servers.filter((item): item is string => typeof item === "string").join(", "),
  })
}

/** The URI, which is what identifies the document; the server name is already the
 *  first half of most URIs, so repeating it would spend the row on nothing. */
export function mcpResourceSubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
) {
  return text(metadata?.["uri"]) ?? text(input?.["uri"]) ?? text(input?.["server"])
}

/** "github: signed in" — the server and where it ended up, which is the only reason
 *  anyone reads an auth row. Falls back to the verb while the call is still running. */
export function mcpAuthSubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
) {
  const server = text(metadata?.["server"]) ?? text(input?.["server"])
  const status = text(metadata?.["status"])
  if (server && status) return `${server}: ${status}`
  return server ?? status ?? text(metadata?.["action"]) ?? text(input?.["action"])
}

/** "2 of 5 running" — a list of subagents is read for how much is still in flight. */
export function agentListSubtitle(metadata: Record<string, unknown> | undefined, i18n: UiI18n) {
  const total = count(metadata?.["count"])
  if (total === undefined) return undefined
  if (total === 0) return i18n.t("ui.tool.agentList.none")
  return i18n.t("ui.tool.agentList.running", { running: count(metadata?.["running"]) ?? 0, count: total })
}

/** Which subagent, and what state it was in — the two halves of "did it finish?". */
export function taskControlSubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
) {
  const id = text(metadata?.["task_id"]) ?? text(input?.["task_id"])
  const status = text(metadata?.["status"])
  if (id && status) return `${id} ${status}`
  return id ?? status
}

/** The worktree's name while it is being made, and what became of it afterwards. */
export function worktreeSubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
  i18n: UiI18n,
) {
  const name = text(metadata?.["name"]) ?? text(input?.["name"])
  const action = text(metadata?.["action"]) ?? text(input?.["action"])
  if (!action) return name ?? searchScope(metadata?.["directory"] ?? input?.["directory"])
  const fate = i18n.t(metadata?.["removed"] === true ? "ui.tool.exitWorktree.removed" : "ui.tool.exitWorktree.kept")
  return name ? `${name} — ${fate}` : fate
}

/** One row for all four board tools: a listing reports how much is still open, and a
 *  single task reports its id with whatever the call knew about it. */
export function taskBoardSubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
  i18n: UiI18n,
) {
  const total = count(metadata?.["count"])
  if (total !== undefined) {
    if (total === 0) return i18n.t("ui.tool.taskBoard.empty")
    return i18n.t("ui.tool.taskBoard.count", { open: count(metadata?.["open"]) ?? 0, count: total })
  }
  const id = text(metadata?.["id"]) ?? text(input?.["taskId"])
  const subject = text(metadata?.["subject"]) ?? text(input?.["subject"])
  if (id && subject) return `#${id} ${subject}`
  const status = text(metadata?.["status"]) ?? text(input?.["status"])
  if (id && status) return i18n.t("ui.tool.taskBoard.status", { id, status })
  if (id) return i18n.t("ui.tool.taskBoard.task", { id })
  return subject
}

/** The file that was touched, or how many there are when nothing in particular was. */
export function memorySubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
  i18n: UiI18n,
) {
  const name = text(metadata?.["name"]) ?? text(input?.["name"])
  if (name) return name
  const files = count(metadata?.["files"])
  if (files === undefined) return undefined
  return i18n.t(files === 1 ? "ui.tool.memory.files.one" : "ui.tool.memory.files.other", { count: files })
}

/** What was said if the call summarised itself, and otherwise where it landed —
 *  a message queued behind a running turn reads differently from one that woke a
 *  subagent up, and that difference is the reason to look at the row. */
export function sendMessageSubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
  i18n: UiI18n,
) {
  const summary = text(metadata?.["summary"]) ?? text(input?.["summary"])
  if (summary) return summary
  const target = text(metadata?.["task_id"]) ?? text(input?.["task_id"])
  if (!target) return undefined
  return i18n.t(metadata?.["delivery"] === "resumed" ? "ui.tool.sendMessage.resumed" : "ui.tool.sendMessage.queued", {
    target,
  })
}

/** How much of the transcript was folded away, or that it was not — a call the model
 *  made and then abandoned must not read as one that discarded the context. */
export function newContextWindowSubtitle(metadata: Record<string, unknown> | undefined, i18n: UiI18n) {
  if (metadata?.["requested"] === false) return i18n.t("ui.tool.newContextWindow.declined")
  const messages = count(metadata?.["messages"])
  if (messages === undefined) return undefined
  return i18n.t(messages === 1 ? "ui.tool.newContextWindow.messages.one" : "ui.tool.newContextWindow.messages.other", {
    count: messages,
  })
}

/** The expression itself for a new schedule — five fields are shorter than any English
 *  paraphrase of them — and the size of the list for everything else. */
export function scheduleSubtitle(
  input: Record<string, unknown> | undefined,
  metadata: Record<string, unknown> | undefined,
  i18n: UiI18n,
) {
  const action = text(metadata?.["action"]) ?? text(input?.["action"])
  const id = text(metadata?.["id"]) ?? text(input?.["id"])
  if (action === "delete" && id) return i18n.t("ui.tool.schedule.deleted", { id })
  const label = text(input?.["label"])
  const cron = text(metadata?.["cron"]) ?? text(input?.["cron"])
  if (action === "create") {
    if (label && cron) return `${label} — ${cron}`
    if (cron) return cron
  }
  const total = count(metadata?.["count"])
  if (total === undefined) return label ?? cron
  return i18n.t(total === 1 ? "ui.tool.schedule.count.one" : "ui.tool.schedule.count.other", { count: total })
}
