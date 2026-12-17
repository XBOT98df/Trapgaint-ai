import type { ToolPart } from "@trapgaint-ai/sdk/v2"
import type { UiI18n } from "@trapgaint-ai/ui/context/i18n"
import { getFilename } from "@trapgaint-ai/core/util/path"
import { redact } from "@trapgaint-ai/core/util/secret"
import { patchFiles } from "./apply-patch-file"
import { lspSubtitle, readRange, readSubtitle, searchScope, searchSubtitle, unifiedExecSubtitle } from "./tool-subtitle"

export type ToolGroupVerb =
  | "read"
  | "searched"
  | "listed"
  | "edited"
  | "created"
  | "searchedFiles"
  | "ran"
  | "fetched"
  | "searchedWeb"
  | "delegated"
  | "other"

export function toolGroupVerb(tool: string): ToolGroupVerb {
  switch (tool) {
    case "read":
    case "loaded":
      return "read"
    case "glob":
      return "searchedFiles"
    case "grep":
    case "lsp":
      return "searched"
    case "list":
      return "listed"
    case "edit":
    case "multiedit":
    case "patch":
    case "apply_patch":
    case "notebook_edit":
      return "edited"
    case "write":
      return "created"
    case "bash":
    case "shell":
    case "unified_exec":
    case "execute":
      return "ran"
    case "webfetch":
      return "fetched"
    case "websearch":
      return "searchedWeb"
    case "task":
      return "delegated"
    default:
      return "other"
  }
}

/** Every file the call touched, so the summary can name one or count them. */
export function toolGroupFiles(part: ToolPart) {
  const input = (part.state.input ?? {}) as Record<string, unknown>
  const metadata = ("metadata" in part.state ? part.state.metadata : undefined) as Record<string, unknown> | undefined
  const paths: string[] = []
  const push = (value: unknown) => {
    if (typeof value === "string" && value.trim()) paths.push(value)
  }

  const diff = metadata?.filediff as { file?: string } | undefined
  // A single edit can report the same file as relative input and an absolute diff path.
  push(diff?.file || input.filePath)
  patchFiles(metadata?.files).forEach((file) => push(file.relativePath || file.filePath))

  return paths
}

export function toolGroupChanges(part: ToolPart) {
  const metadata = ("metadata" in part.state ? part.state.metadata : undefined) as Record<string, unknown> | undefined
  const result: { additions: number; deletions: number }[] = []
  const diff = metadata?.filediff as { additions?: number; deletions?: number } | undefined
  if (diff && (diff.additions || diff.deletions))
    result.push({ additions: diff.additions ?? 0, deletions: diff.deletions ?? 0 })
  patchFiles(metadata?.files).forEach((file) => result.push({ additions: file.additions, deletions: file.deletions }))
  return result
}

/** A phone can review the recorded edit even when its workspace has no Git snapshots. */
export function completedToolEditChanges(part: ToolPart) {
  if (part.state.status !== "completed") return []
  if (part.tool === "patch" || part.tool === "apply_patch") return toolGroupChanges(part)
  if (part.tool !== "edit" && part.tool !== "write" && part.tool !== "notebook_edit") return []
  const metadata = part.state.metadata
  const diff = metadata?.filediff
  if (!diff || typeof diff !== "object") return []
  const patch = "patch" in diff ? diff.patch : metadata.diff
  const recorded =
    (typeof patch === "string" && /^@@ /m.test(patch)) ||
    ("before" in diff &&
      typeof diff.before === "string" &&
      "after" in diff &&
      typeof diff.after === "string" &&
      diff.before !== diff.after)
  return recorded ? toolGroupChanges(part) : []
}

const capitalize = (value: string) => (value ? value.charAt(0).toUpperCase() + value.slice(1) : "")

/** A heading is one line, and the target span ellipsizes to whatever the row has
 *  room for, so the cap is only here to keep a runaway command out of the DOM. */
const MAX_TARGET_LENGTH = 120

function oneLine(value: unknown) {
  if (typeof value !== "string") return undefined
  // A command arrives with its newlines and its indentation; a heading has room
  // for neither, and the row underneath still holds the whole thing.
  const collapsed = value.replace(/\s+/g, " ").trim()
  if (!collapsed) return undefined
  if (collapsed.length <= MAX_TARGET_LENGTH) return collapsed
  return collapsed.slice(0, MAX_TARGET_LENGTH - 1) + "…"
}

export function toolGroupObject(part: ToolPart, i18n: UiI18n) {
  const input = (part.state.input ?? {}) as Record<string, unknown>
  const metadata = ("metadata" in part.state ? part.state.metadata : undefined) as Record<string, unknown> | undefined

  switch (toolGroupVerb(part.tool)) {
    case "ran":
      return oneLine(redact(unifiedExecSubtitle(input, metadata) ?? ""))
    case "searchedFiles":
    case "searched":
      return oneLine(part.tool === "lsp" ? lspSubtitle(input) : searchSubtitle(input.pattern, input.path, i18n))
    case "listed":
      return oneLine(searchScope(input.path))
    case "fetched":
      return oneLine(input.url)
    case "delegated":
      return oneLine(input.description)
    // An MCP or plugin call has no argument we know how to read, so its own name
    // is the most the heading can say about it.
    case "other":
      return oneLine(part.tool)
    default:
      return undefined
  }
}

export function toolAction(verb: ToolGroupVerb, pending: boolean, i18n: UiI18n) {
  if (pending) return i18n.t(`ui.messagePart.group.active.${verb}`)
  return capitalize(i18n.t(`ui.messagePart.group.verb.${verb}`))
}

function action(part: ToolPart) {
  if (part.tool === "write" && "metadata" in part.state && part.state.metadata?.exists) return "edited"
  return toolGroupVerb(part.tool)
}

/** A running group follows the current step. Settled groups describe each action
 * once, in encounter order, counting repeated reads of the same file only once. */
export function toolGroupSummary(parts: ToolPart[], i18n: UiI18n, active = false) {
  const completed = parts.filter((part) => part.state.status === "completed")
  const changes = completed.flatMap(toolGroupChanges)
  const failed = parts.filter((part) => part.state.status === "error").length
  const current =
    active &&
    (parts.findLast((part) => part.state.status === "running") ??
      parts.findLast((part) => part.state.status === "pending"))
  const calls = current ? [current] : completed
  const first = calls[0]
  if (!first) return { verb: failed ? i18n.plural("ui.messagePart.group.failed", failed) : "", target: "", changes }

  const withFailures = (actions: string) =>
    failed
      ? i18n.t("ui.messagePart.group.withFailures", {
          actions,
          failures: i18n.plural("ui.messagePart.group.failed", failed),
        })
      : actions
  const groups = new Map<ToolGroupVerb, { count: number; files: Set<string> }>()
  calls.forEach((part) => {
    const kind = action(part)
    const group = groups.get(kind) ?? { count: 0, files: new Set<string>() }
    group.count++
    toolGroupFiles(part).forEach((file) => group.files.add(file))
    groups.set(kind, group)
  })

  const kind = action(first)
  const files = groups.get(kind)!.files
  const path = files.size === 1 ? files.values().next().value : undefined
  const reads = groups.get("read")?.files
  const edits = groups.get("edited")?.files
  if (
    !failed &&
    groups.size === 2 &&
    path &&
    reads?.size === 1 &&
    edits?.size === 1 &&
    reads.has(path) &&
    edits.has(path)
  ) {
    return { verb: i18n.t("ui.messagePart.group.readEdited"), target: getFilename(path), changes }
  }
  if (groups.size === 1 && (current || !failed)) {
    const target = path ? getFilename(path) : calls.length === 1 ? toolGroupObject(first, i18n) : undefined
    if (target || current) {
      const verb = withFailures(toolAction(kind, !!current, i18n))
      if (kind !== "read" || !target) return { verb, target: target ?? "", changes }
      const ranges = calls.map((part) =>
        readRange(part.state.input, "metadata" in part.state ? part.state.metadata : undefined, i18n),
      )
      return { verb, target: readSubtitle(target, ranges), changes }
    }
  }

  const labels = [...groups.entries()]
    .sort(([a], [b]) => Number(a === "other") - Number(b === "other"))
    .map(([verb, group]) => {
      if (verb === "searched") return i18n.t("ui.messagePart.group.searched")
      if (verb === "searchedFiles") return i18n.t(`ui.messagePart.group.verb.${verb}`)
      const count =
        verb === "read" || verb === "edited" || verb === "created" ? group.files.size || group.count : group.count
      return i18n.plural(`ui.messagePart.group.${verb}`, count)
    })
  const actions = capitalize(labels.reduce((first, next) => i18n.t("ui.messagePart.group.combine", { first, next })))
  return { verb: withFailures(actions), target: "", changes }
}
