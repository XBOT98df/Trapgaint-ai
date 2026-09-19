import stripAnsi from "strip-ansi"

/** Values that are not text arrive as JSON; a cycle or a BigInt would throw, and a tool
 *  row is not worth losing over one unprintable argument. */
function json(value: unknown) {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * MCP and plugin arguments are arbitrary JSON, and a tool card's trigger can only carry
 * three primitive ones — objects and arrays never reach it at all. So the body restates
 * the whole payload: one `key: value` line per entry, scalars bare, anything structured
 * as compact JSON, and a multi-line string opened onto its own indented block so a
 * prompt or a patch handed to a server stays readable instead of collapsing into a row.
 */
export function toolPayload(input: Record<string, unknown> | undefined) {
  if (!input) return ""
  const lines: string[] = []
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue
    if (typeof value === "string" && /\r|\n/.test(value)) {
      lines.push(`${key}:`)
      for (const line of value.split(/\r\n?|\n/)) lines.push(`  ${line}`)
      continue
    }
    if (typeof value === "string") {
      lines.push(`${key}: ${value}`)
      continue
    }
    if (value === null || typeof value === "number" || typeof value === "boolean") {
      lines.push(`${key}: ${String(value)}`)
      continue
    }
    lines.push(`${key}: ${json(value)}`)
  }
  return lines.join("\n")
}

/**
 * Whatever a tool printed, as a terminal would show it: no escape codes, no carriage
 * returns, and ending on its last line of output rather than on empty rows. Candidates
 * are tried in order so a renderer can prefer the part's own output and fall back to
 * whatever the tool left in its metadata.
 */
export function toolText(...candidates: Array<unknown>) {
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || candidate.length === 0) continue
    return stripAnsi(candidate)
      .replace(/\r\n?/g, "\n")
      .replace(/\n+$/, "")
  }
  return ""
}
