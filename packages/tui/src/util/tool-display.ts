// Longest detail we splice into a one-line activity label. Past this the row
// wraps and the verb — the part that says what is happening — scrolls away.
const MAX_DETAIL_LENGTH = 60

/**
 * Present-tense label for a tool call, derived only from the call's input:
 * "Reading src/foo.ts", "Running bun test", "Searching for TODO".
 *
 * Every caller sees raw model input, so a field may be missing, half-streamed,
 * or the wrong type. Each entry falls back to a verb-only phrase ("Reading
 * file") so the label is usable from the moment the call appears, before its
 * arguments finish arriving and long before the tool reports a title.
 *
 * Returns undefined for a tool with no entry — the long tail of tools, MCP, and
 * plugin tools — so callers keep whatever fallback they already had.
 */
export function toolActivity(value: {
  tool: string
  input?: Record<string, unknown>
  /** Shortens file paths for display, e.g. cwd-relative or `~`-prefixed. */
  path?: (value: string) => string
}): string | undefined {
  const input = value.input ?? {}
  const detail = (key: string, ...rest: string[]) => {
    const found = [key, ...rest].map((name) => input[name]).find((item) => typeof item === "string" && item.length > 0)
    if (typeof found !== "string") return undefined
    // A bash command or a description can be multi-line; a label cannot.
    const collapsed = found.replace(/\s+/g, " ").trim()
    if (!collapsed) return undefined
    if (collapsed.length <= MAX_DETAIL_LENGTH) return collapsed
    return collapsed.slice(0, MAX_DETAIL_LENGTH - 1) + "…"
  }
  const file = (key: string, ...rest: string[]) => {
    const found = detail(key, ...rest)
    if (!found || !value.path) return found
    return value.path(found)
  }
  const label = (verb: string, found?: string, fallback?: string) => {
    const tail = found ?? fallback
    return tail ? `${verb} ${tail}` : verb
  }

  switch (value.tool) {
    case "bash": {
      // `description` is asked for as a user-facing summary of the command, so it
      // already reads as a phrase and stands on its own; a raw command needs the
      // verb in front of it to read as an activity at all.
      const described = detail("description")
      if (described) return described
      return label("Running", detail("command"), "command")
    }
    case "unified_exec": {
      const command = detail("command", "input")
      if (command) return `Running ${command}`
      return input.close === true ? "Closing the session" : "Running command"
    }
    case "read":
      return label("Reading", file("filePath", "filepath"), "file")
    case "write":
      return label("Writing", file("filePath", "filepath"), "file")
    case "edit":
      return label("Editing", file("filePath", "filepath"), "file")
    case "notebook_edit":
      return label("Editing notebook", file("filePath", "filepath"))
    case "apply_patch":
      return "Applying patch"
    case "grep":
      return label("Searching for", detail("pattern"), "content")
    case "glob":
      return label("Finding", detail("pattern"), "files")
    case "webfetch":
      return label("Fetching", detail("url"), "from the web")
    case "websearch": {
      const query = detail("query")
      return query ? `Searching for ${query}` : "Searching the web"
    }
    case "task":
      return detail("description") ?? "Running task"
    case "skill":
      return label("Loading skill", detail("name"))
    case "lsp": {
      const target = file("filePath", "filepath")
      const operation = detail("operation") ?? "lsp"
      return target ? `Running ${operation} on ${target}` : `Running ${operation}`
    }
    case "memory": {
      const action = detail("action")
      const verb = MEMORY_VERBS[action ?? ""]
      if (!verb) return "Reading memory"
      return label(verb, action === "list" ? undefined : detail("name"))
    }
    case "todowrite":
      return "Updating todos"
    case "question":
      return "Asking a question"
    case "tool_search":
      return label("Searching tools for", detail("query"), "tools")
    case "context_remaining":
      return "Checking remaining context"
    case "current_time":
      return "Checking the time"
    case "sleep":
      return "Waiting"
    case "new_context_window":
      return "Compacting the conversation"
    default:
      return undefined
  }
}

const MEMORY_VERBS: Record<string, string | undefined> = {
  list: "Listing memories",
  read: "Reading memory",
  write: "Writing memory",
  delete: "Deleting memory",
}

export function webSearchProviderLabel(provider: unknown) {
  if (provider === "parallel") return "Parallel Web Search"
  if (provider === "exa") return "Exa Web Search"
  return "Web Search"
}

export function toolDisplayMetadata(state: unknown): Record<string, unknown> {
  if (!state || typeof state !== "object" || Array.isArray(state)) return {}
  if (!("status" in state) || state.status === "pending") return {}
  if (!("structured" in state) || !state.structured || typeof state.structured !== "object") return {}
  if (Array.isArray(state.structured)) return {}
  return state.structured as Record<string, unknown>
}
