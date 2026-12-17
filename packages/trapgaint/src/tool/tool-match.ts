// Describe operations using common terms that may be missing from terse tool names.
const terms = new Map([
  ["bash", "execute run shell terminal command commands script"],
  ["read", "open view file contents directory"],
  ["write", "create save new file"],
  ["edit", "replace modify change update file"],
  ["apply_patch", "edit replace modify change update files"],
  ["glob", "find list files filenames paths pattern directory"],
  ["grep", "search text content contents files regex pattern"],
  ["history_search", "recall earlier previous chat conversation decision requirement messages"],
  ["workspace_search", "locate implementation codebase feature symbol definition behavior"],
  ["webfetch", "open read fetch web page website url"],
  ["download", "download save retrieve fetch web internet online url file pdf document binary curl wget resume"],
  ["websearch", "search web internet online"],
  ["task", "delegate subagent parallel research"],
  ["create_pdf", "save export print document documents pdf"],
  ["set_alarm", "alarm clock wake"],
])
const common = new Set(["a", "an", "and", "by", "for", "from", "how", "in", "is", "of", "on", "the", "to", "with"])

export function keywords(query: string) {
  const split = query
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
  return [...new Set(split.filter((word) => word && !common.has(word)))].slice(0, 32)
}

export function score(name: string, words: string[], description = "") {
  const tokens = keywords(name)
  const tags = terms.get(name)?.split(" ")
  const text = description.toLowerCase()
  return words.reduce((sum, word) => {
    if (name.toLowerCase() === word) return sum + 12
    if (tokens.includes(word)) return sum + 8
    if (tags?.includes(word)) return sum + 6
    if (word.length >= 3 && tokens.some((token) => token.includes(word))) return sum + 3
    return sum + Number(text.includes(word))
  }, 0)
}

// Suggestions are never dispatched. The model must choose an exposed tool and supply its schema.
export function toolCorrection(name: string, available: string[]) {
  if (available.includes(name)) return "Check the parameter schema and correct the arguments before retrying."
  const words = keywords(name)
  const candidates = available
    .filter((tool) => tool !== "invalid" && tool !== "_noop" && tool !== "tool_search")
    .map((tool) => ({ tool, rank: score(tool, words) }))
    .filter((entry) => entry.rank > 0)
    .toSorted((a, b) => b.rank - a.rank)
    .slice(0, 3)
  if (candidates.length)
    return (
      "Check the available definitions for " +
      candidates.map((item) => item.tool).join(", ") +
      ". Use the matching schema."
    )
  if (available.includes("tool_search"))
    return "Use tool_search to look up the required capability before trying another name."
  return "Use only the tools available in this turn."
}
