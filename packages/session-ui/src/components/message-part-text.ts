export function readPartText(accum: Record<string, string> | undefined, part: { id: string; text?: string }): string {
  return (accum?.[part.id] ?? part.text ?? "").trim()
}

/** A provider may send the opening Markdown marker several deltas before the title is complete. */
export function reasoningSummary(text: string, streaming: boolean): { heading?: string; body: string } {
  const source = text.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "")
  const newline = source.indexOf("\n")
  const first = newline < 0 ? source : source.slice(0, newline)
  const rest = newline < 0 ? "" : source.slice(newline + 1)
  const bold = first.match(/^ {0,3}(\*\*|__)(\S.*?)\1/)
  if (bold) return titledSummary(bold[2], source.slice(bold[0].length).replace(/^[ \t]+/, ""))

  const html = first.match(/^ {0,3}<h([1-6])(?:\s[^>]*)?>(.*?)<\/h\1>[ \t]*$/i)
  if (html) return titledSummary(html[2].replace(/<[^>]+>/g, ""), rest)

  if (newline >= 0 || !streaming) {
    const atx = first.match(/^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/)
    if (atx) return titledSummary(atx[1], rest)
  }
  const underline = rest.match(/^ {0,3}(?:=+|-+)[ \t]*(?:\n|$)/)
  if (underline && !/^(?: {4}|\t)/.test(first)) return titledSummary(first, rest.slice(underline[0].length))

  if (streaming && newline < 0) {
    if (/^ {0,3}(?:\*\*|__|[*_]$|#{1,6}(?:[ \t]|$))/.test(first)) return { body: "" }
  }
  return { body: source.trimEnd() }
}

function titledSummary(heading: string, body: string) {
  return {
    heading: heading
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .trim(),
    body: body.replace(/^(?:[ \t]*\n)+/, "").trimEnd(),
  }
}
