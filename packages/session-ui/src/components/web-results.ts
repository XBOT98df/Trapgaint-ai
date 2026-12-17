export function webUrl(value: string) {
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return
  const url = new URL(value)
  if (!url.username && !url.password) return url
}

export function searchResults(output: string) {
  const results = new Map<string, { url: URL; title: string }>()
  function add(value: string, title = "") {
    const url = webUrl(value)
    if (!url || results.has(url.href)) return
    results.set(url.href, { url, title: title.trim() })
  }

  // Prefer the provider's result fields over unrelated links inside page excerpts.
  if (/^\s*(?:\{|\[\s*\{)/.test(output)) {
    const data = parseResults(output)
    if (Array.isArray(data)) {
      data.forEach((item) => {
        if (typeof item?.url === "string") add(item.url, typeof item.title === "string" ? item.title : "")
      })
      return [...results.values()]
    }
  }

  let title = ""
  for (const field of output.matchAll(/^[ \t]*(Title|URL):[ \t]*(.*)$/gim)) {
    if (field[1].toLowerCase() === "title") {
      title = field[2]
      continue
    }
    add(field[2].trim(), title)
    title = ""
  }
  if (!results.size) {
    for (const match of output.matchAll(/(?:\[([^\[\]\n]+)\]\()?(https?:\/\/[^\s<>"'\x60)\]]+)/gi)) {
      add(match[2].replace(/[,.;:!?]+$/, ""), match[1])
    }
  }
  return [...results.values()]
}

function parseResults(output: string) {
  try {
    const data: unknown = JSON.parse(output)
    if (data && typeof data === "object" && "results" in data) return data.results
    return data
  } catch {
    // Truncated tool output can still contain usable links.
    return undefined
  }
}
