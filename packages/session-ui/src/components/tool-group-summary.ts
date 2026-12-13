import type { ToolPart } from "@trapgaint-ai/sdk/v2"
import type { UiI18n } from "@trapgaint-ai/ui/context/i18n"
import { getFilename } from "@trapgaint-ai/core/util/path"
import { patchFiles } from "./apply-patch-file"
import { lspSubtitle, readRange, readSubtitle, searchScope, searchSubtitle, unifiedExecSubtitle } from "./tool-subtitle"

export type ToolGroupVerb =
  | "read"
  | "searched"
  | "listed"
  | "edited"
  | "wrote"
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
      return "wrote"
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

/** Calls that only went looking. A run made up of nothing else is an
 *  exploration, and codex gives those a single word with no object. */
const EXPLORING: ToolGroupVerb[] = ["read", "searched", "listed", "fetched", "searchedWeb"]

/** Which call speaks for the run: the change it made, else what it ran, else
 *  what it looked at. Unknown tools go last -- "used" says less than the verbs
 *  around it. */
const LEAD: ToolGroupVerb[] = [
  "edited",
  "wrote",
  "ran",
  "delegated",
  "searched",
  "read",
  "listed",
  "fetched",
  "searchedWeb",
  "other",
]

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

/** What a verb counts when none of its calls named a file, so the summary can
 *  say "Ran 2 commands" instead of pinning a bare number to the row. */
export function toolGroupCountKey(verb: ToolGroupVerb) {
  switch (verb) {
    case "ran":
      return "ui.messagePart.group.count.commands" as const
    case "searched":
      return "ui.messagePart.group.count.patterns" as const
    case "searchedWeb":
      return "ui.messagePart.group.count.searches" as const
    case "listed":
      return "ui.messagePart.group.count.directories" as const
    case "fetched":
      return "ui.messagePart.group.count.pages" as const
    case "read":
    case "edited":
    case "wrote":
      return "ui.messagePart.group.files" as const
    default:
      return "ui.messagePart.group.count.tools" as const
  }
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

/** What a lone call was pointed at, for a run whose heading would otherwise be a
 *  bare verb: "Ran bun test", which is how codex heads a single command. Only
 *  ever the object — the verb is already rendered beside it, so a phrase that
 *  carries its own ("Running the test suite") would read twice. A verb that
 *  already names what it acted on, like "searched the web", takes nothing. */
export function toolGroupObject(part: ToolPart, i18n: UiI18n) {
  const input = (part.state.input ?? {}) as Record<string, unknown>
  const metadata = ("metadata" in part.state ? part.state.metadata : undefined) as Record<string, unknown> | undefined

  switch (toolGroupVerb(part.tool)) {
    case "ran":
      return oneLine(unifiedExecSubtitle(input, metadata))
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

/** When a lone call named nothing readable, the heading still says what kind of
 *  thing the verb acted on — "Ran a command" — instead of standing as a bare verb.
 *  This is how Claude Code heads the same call. "searchedWeb" already carries its
 *  object ("searched the web"), so it takes nothing. */
export function toolGroupObjectFallback(verb: ToolGroupVerb, i18n: UiI18n) {
  switch (verb) {
    case "ran":
      return i18n.t("ui.messagePart.group.one.command")
    case "searched":
      return i18n.t("ui.messagePart.group.one.pattern")
    case "listed":
      return i18n.t("ui.messagePart.group.one.directory")
    case "fetched":
      return i18n.t("ui.messagePart.group.one.page")
    case "read":
    case "edited":
    case "wrote":
      return i18n.t("ui.messagePart.group.one.file")
    case "delegated":
      return i18n.t("ui.messagePart.group.one.task")
    case "other":
      return i18n.t("ui.messagePart.group.one.tool")
    case "searchedWeb":
      return undefined
  }
}

/** "Explored", "Edited among_us.py", "Ran 2 commands" -- one verb for the run,
 *  the way codex heads its cells. A run that only looked around says so and
 *  stops there, since the files it opened are the list underneath; a run that
 *  changed something leads with the change and names the file it landed in.
 *  The object and the diff stats come from the calls that verb covers, so a
 *  read in the same run cannot inflate them. */
export function toolGroupSummary(parts: ToolPart[], i18n: UiI18n, active = false) {
  const byVerb = new Map<ToolGroupVerb, ToolPart[]>()
  parts.forEach((part) => {
    const verb = toolGroupVerb(part.tool)
    const existing = byVerb.get(verb)
    if (existing) existing.push(part)
    else byVerb.set(verb, [part])
  })

  const kinds = [...byVerb.keys()]
  const empty: { additions: number; deletions: number }[] = []
  if (kinds.length > 1 && kinds.every((kind) => EXPLORING.includes(kind)))
    return {
      verb: capitalize(i18n.t(active ? "ui.messagePart.group.verb.exploring" : "ui.messagePart.group.verb.explored")),
      target: "",
      changes: empty,
    }

  const lead = LEAD.find((verb) => byVerb.has(verb)) ?? "other"
  // An edit and a write both land as a changed file, so one heading covers
  // both and each contributes its diff.
  const covered =
    lead === "edited" || lead === "wrote"
      ? [...(byVerb.get("edited") ?? []), ...(byVerb.get("wrote") ?? [])]
      : (byVerb.get(lead) ?? [])

  const files = new Set<string>()
  const changes: { additions: number; deletions: number }[] = []
  covered.forEach((part) => {
    toolGroupFiles(part).forEach((path) => files.add(path))
    toolGroupChanges(part).forEach((change) => changes.push(change))
  })

  const names = [...files]
  const target = (() => {
    if (names.length === 1) {
      const name = getFilename(names[0]!)
      // A closed run of reads over one file still has its slices to show, the
      // way Claude Code writes them: "processor.ts (120–279, 278–517)".
      if (lead !== "read") return name
      return readSubtitle(
        name,
        covered.map((part) =>
          readRange(
            part.state.input as Record<string, unknown> | undefined,
            ("metadata" in part.state ? part.state.metadata : undefined) as Record<string, unknown> | undefined,
            i18n,
          ),
        ),
      )
    }
    if (names.length > 1) return i18n.t("ui.messagePart.group.files", { count: names.length })
    if (covered.length > 1) return i18n.t(toolGroupCountKey(lead), { count: covered.length })
    // The count strings only ever read as plurals, so a lone call names the thing it
    // was pointed at instead. When even that is missing — a command still streaming
    // its text, an edit whose path has not landed — it names the kind of thing,
    // "Ran a command", the way Claude Code does, rather than standing as a bare verb.
    const only = covered[0]
    return (only ? toolGroupObject(only, i18n) : undefined) ?? toolGroupObjectFallback(lead, i18n) ?? ""
  })()

  return { verb: capitalize(i18n.t(`ui.messagePart.group.verb.${lead}`)), target, changes }
}
