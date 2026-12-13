import type { Highlight } from "@/components/dialog-release-notes"

export async function fetchChangelog(fetcher: typeof fetch, signal: AbortSignal): Promise<unknown> {
  const response = await fetcher("https://trapgaint.bond/changelog.json", {
    signal,
    headers: { Accept: "application/json" },
    cache: "no-cache",
  })
  if (!response.ok) throw new Error(`Changelog request failed (${response.status})`)
  return response.json()
}

export function releaseHistory(value: unknown) {
  const releases = parseChangelog(value)
  if (!releases) throw new Error("Invalid changelog")
  return releases.flatMap((release) => {
    if (!release.tag) return []
    return [
      {
        tag: release.tag,
        title: release.title ?? release.tag,
        published: release.published,
        prerelease: release.prerelease,
        notes:
          release.notes ?? release.highlights.map((item) => [item.title, item.description].join("\n")).join("\n\n"),
      },
    ]
  })
}

type ParsedRelease = {
  tag?: string
  published?: string
  title?: string
  notes?: string
  prerelease: boolean
  highlights: Highlight[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function getText(value: unknown): string | undefined {
  if (typeof value === "string") {
    const text = value.trim()
    return text.length > 0 ? text : undefined
  }

  if (typeof value === "number") return String(value)
  return
}

function normalizeVersion(value: string | undefined) {
  const text = value?.trim()
  if (!text) return
  return text.startsWith("v") || text.startsWith("V") ? text.slice(1) : text
}

function parseMedia(value: unknown, alt: string): Highlight["media"] | undefined {
  if (!isRecord(value)) return
  const type = getText(value.type)?.toLowerCase()
  const src = getText(value.src) ?? getText(value.url)
  if (!src) return
  if (type !== "image" && type !== "video") return

  return { type, src, alt }
}

function parseHighlight(value: unknown): Highlight | undefined {
  if (!isRecord(value)) return

  const title = getText(value.title)
  if (!title) return

  const description = getText(value.description) ?? getText(value.shortDescription)
  if (!description) return

  const media = parseMedia(value.media, title)
  return { title, description, media }
}

function parseRelease(value: unknown): ParsedRelease | undefined {
  if (!isRecord(value) || value.draft === true) return
  const tag = getText(value.tag) ?? getText(value.tag_name) ?? getText(value.name)

  const published = getText(value.published)
  const release = {
    tag,
    published: published && Number.isFinite(Date.parse(published)) ? published : undefined,
    title: getText(value.title),
    notes: getText(value.notes),
    prerelease: value.prerelease === true,
  }
  if (!Array.isArray(value.highlights)) return { ...release, highlights: [] }

  const highlights = value.highlights.flatMap((group) => {
    if (!isRecord(group)) return []

    const source = getText(group.source)
    if (!source) return []
    if (!source.toLowerCase().includes("desktop")) return []

    if (Array.isArray(group.items)) {
      return group.items.map((item) => parseHighlight(item)).filter((item): item is Highlight => item !== undefined)
    }

    const item = parseHighlight(group)
    if (!item) return []
    return [item]
  })

  return { ...release, highlights }
}

function parseChangelog(value: unknown): ParsedRelease[] | undefined {
  if (Array.isArray(value)) {
    return value.map(parseRelease).filter((release): release is ParsedRelease => release !== undefined)
  }

  if (!isRecord(value)) return
  if (!Array.isArray(value.releases)) return

  return value.releases.map(parseRelease).filter((release): release is ParsedRelease => release !== undefined)
}

function sliceHighlights(input: { releases: ParsedRelease[]; current?: string; previous?: string }) {
  const current = normalizeVersion(input.current)
  const previous = normalizeVersion(input.previous)
  const releases = input.releases

  const start = (() => {
    if (!current) return 0
    const index = releases.findIndex((release) => normalizeVersion(release.tag) === current)
    return index === -1 ? 0 : index
  })()

  const end = (() => {
    if (!previous) return releases.length
    const index = releases.findIndex((release, i) => i >= start && normalizeVersion(release.tag) === previous)
    return index === -1 ? releases.length : index
  })()

  const highlights = releases.slice(start, end).flatMap((release) => release.highlights)
  const seen = new Set<string>()
  const unique = highlights.filter((highlight) => {
    const key = dedupeKey(highlight)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return unique.slice(0, 5)
}

function dedupeKey(highlight: Highlight) {
  return [highlight.title, highlight.description, highlight.media?.type ?? "", highlight.media?.src ?? ""].join("\n")
}

export function loadReleaseHighlights(value: unknown, current?: string, previous?: string) {
  const releases = parseChangelog(value)?.filter((release) => !release.prerelease)
  if (!releases?.length) return []
  return sliceHighlights({ releases, current, previous })
}
