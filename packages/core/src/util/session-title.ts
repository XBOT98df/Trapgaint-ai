const limit = 28
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" })

export function compactSessionTitle(title: string) {
  const text = title.replace(/https?:\/\/[^\s<>]+/gi, (url) =>
    URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : url,
  )
  if (text.length <= limit) return text

  // Keep emoji and combining characters intact, even in names without spaces.
  const parts = Array.from(graphemes.segment(text), (part) => part.segment)
  if (parts.length <= limit) return text
  const prefix = parts.slice(0, limit)
  const space = prefix.lastIndexOf(" ")
  const end = space < limit / 2 ? limit - 1 : space
  return prefix.slice(0, end).join("").trimEnd() + "…"
}
