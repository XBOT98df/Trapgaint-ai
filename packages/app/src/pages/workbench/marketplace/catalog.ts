export const sections = ["plugins", "mcps", "skills", "subagents", "rules", "commands", "hooks"] as const
export type Section = (typeof sections)[number]
export const sources = ["openai", "cursor"] as const
export type Source = (typeof sources)[number]
export const docs = {
  plugins: "plugins",
  mcps: "mcp-servers",
  skills: "skills",
  subagents: "agents",
  rules: "rules",
  commands: "commands",
  hooks: "plugins",
} as const

// The catalog is untrusted metadata. Only these reviewed remote endpoints can be added to the agent.
export const connections = {
  figma: ["Figma", "https://mcp.figma.com/mcp"],
  notion: ["Notion", "https://mcp.notion.com/mcp"],
  linear: ["Linear", "https://mcp.linear.app/mcp"],
  canva: ["Canva", "https://mcp.canva.com/mcp"],
  supabase: ["Supabase", "https://mcp.supabase.com/mcp"],
  todoist: ["Todoist", "https://ai.todoist.net/mcp"],
  vercel: ["Vercel", "https://mcp.vercel.com"],
  stripe: ["Stripe", "https://mcp.stripe.com"],
  sentry: ["Sentry", "https://mcp.sentry.dev/mcp"],
  "openai-developers": ["OpenAI Docs", "https://developers.openai.com/mcp"],
  "atlassian-rovo": ["Atlassian Rovo", "https://mcp.atlassian.com/v1/mcp/authv2"],
  cloudflare: ["Cloudflare", "https://mcp.cloudflare.com/mcp"],
  intercom: ["Intercom", "https://mcp.intercom.com/mcp"],
  dropbox: ["Dropbox", "https://mcp.dropbox.com/mcp"],
  datadog: ["Datadog", "https://mcp.datadoghq.com/v1/mcp"],
  posthog: ["PostHog", "https://mcp.posthog.com/mcp"],
  clickup: ["ClickUp", "https://mcp.clickup.com/mcp"],
  mixpanel: ["Mixpanel", "https://mcp.mixpanel.com/mcp"],
  calendly: ["Calendly", "https://mcp.calendly.com/"],
} as const
export type Connection = keyof typeof connections
export const curated = Object.keys(connections) as Connection[]
export const featured = curated.slice(0, 9)

export type Listing = {
  id: string
  name: string
  slug: string
  kind: Section
  description?: string
  category?: string
  icon?: string
  connection?: Connection
  links: { source: Source; url: string }[]
  parent?: string
  preview?: string
  server?: string
  prompt?: string
}

const manifests = {
  openai: ".agents/plugins/marketplace.json",
  cursor: ".cursor-plugin/marketplace.json",
}
const displayNames: Record<string, string> = {
  github: "GitHub",
  gmail: "Gmail",
  "build-ios-apps": "Build iOS Apps",
  "build-macos-apps": "Build macOS Apps",
  "google-drive": "Google Drive",
  "openai-developers": "OpenAI Docs",
  "monday-com": "monday.com",
  "coderabbit": "CodeRabbit",
  "chatgpt": "ChatGPT",
  "circleci": "CircleCI",
}
const slugPattern = /^[a-z0-9][a-z0-9_-]{0,99}$/
const safePath = /^[\w-]+(?:\/[\w-]+)*$/
const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value)
const text = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 800) : undefined
const title = (slug: string) => displayNames[slug] ?? slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase())
const raw = (source: Source, path: string) => `https://raw.githubusercontent.com/${source}/plugins/main/${path}`
const repo = (source: Source, path: string) => `https://github.com/${source}/plugins/tree/main/${path}`

export async function fetchCatalog(source: Source, signal: AbortSignal) {
  return readPlugins(source, await request(raw(source, manifests[source]), signal).then((res) => res.json()))
}

export async function fetchContents(source: Source, signal: AbortSignal) {
  const response = await request(`https://api.github.com/repos/${source}/plugins/git/trees/main?recursive=1`, signal)
  return readContents(await response.json())
}

export async function fetchPreview(url: string, signal: AbortSignal) {
  const response = await request(url, signal)
  const content = await response.text()
  if (!content.trim() || content.length > 100_000 || content.includes("\0")) throw new Error("Invalid preview")
  return content
}

async function request(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    credentials: "omit",
    referrerPolicy: "no-referrer",
    cache: "no-cache",
    redirect: "error",
  })
  if (!response.ok) throw new Error(`Marketplace request failed (${response.status})`)
  return response
}

export function readPlugins(source: Source, value: unknown) {
  if (!isObject(value) || !Array.isArray(value.plugins)) throw new Error("Invalid marketplace")
  const plugins = value.plugins.flatMap((item) => {
    if (!isObject(item) || typeof item.name !== "string" || !slugPattern.test(item.name)) return []
    if (isObject(item.policy) && item.policy.installation === "NOT_AVAILABLE") return []
    const info = isObject(item.interface) ? item.interface : undefined
    const origin = item.source
    const path = typeof origin === "string" ? origin : isObject(origin) ? text(origin.path)?.replace(/^\.\//, "") : undefined
    const external = isObject(origin) && (origin.source === "url" || origin.source === "git-subdir") ? text(origin.url) : undefined
    if (external && !/^https:\/\/github\.com\/[\w-]+\/[\w.-]+(?:\.git)?$/.test(external)) return []
    if (!external && (!path || !safePath.test(path))) return []
    return [{
      slug: item.name,
      name: text(info?.displayName) || title(item.name),
      description: text(item.description) || text(info?.shortDescription),
      category: text(item.category),
      source,
      path: external ? undefined : path,
      url: external?.replace(/\.git$/, "") ?? repo(source, path!),
    }]
  })
  if (!plugins.length) throw new Error("Empty marketplace")
  return plugins
}

type File = { kind: Section; name: string; path: string }
type Contents = Record<string, { files: File[]; icon?: string }>

// Keep only direct plugin surfaces. A skill's examples, test fixtures and supporting files aren't separate listings.
export function readContents(value: unknown): Contents {
  if (!isObject(value) || !Array.isArray(value.tree) || value.truncated) throw new Error("Invalid marketplace tree")
  const contents: Contents = Object.create(null)
  for (const entry of value.tree) {
    if (!isObject(entry) || entry.type !== "blob" || typeof entry.path !== "string") continue
    const match = /^((?:plugins\/|third_party\/)?[\w-]+)\/(.+)$/.exec(entry.path)
    if (!match) continue
    const relative = match[2]
    const skill = /^skills\/([\w-]+)\/SKILL\.md$/.exec(relative)
    const file = /^(agents|rules|commands)\/([\w-]+)\.mdc?$/.exec(relative)
    const group = contents[match[1]] ??= { files: [] }
    if (skill) group.files.push({ kind: "skills", name: skill[1], path: entry.path })
    if (file) group.files.push({ kind: file[1] === "agents" ? "subagents" : file[1] as Section, name: file[2], path: entry.path })
    if (/^\.?mcp\.json$/.test(relative)) group.files.push({ kind: "mcps", name: "mcp", path: entry.path })
    if (/^(hooks\/)?hooks\.json$/.test(relative)) group.files.push({ kind: "hooks", name: "hooks", path: entry.path })
    if (/^assets\/(logo|app-icon|icon|composer-icon|[\w-]+-small)\.(png|svg|webp)$/.test(relative) &&
      (!group.icon || relative.startsWith("assets/logo.")) && typeof entry.size === "number" && entry.size < 180_000) {
      group.icon = entry.path
    }
  }
  return contents
}

export function catalog(entries: { source: Source; plugins?: ReturnType<typeof readPlugins>; contents?: Contents }[]) {
  const listings = new Map<string, Listing>()
  for (const key of curated) {
    const source = ["intercom", "todoist", "mixpanel", "calendly"].includes(key) ? "cursor" : "openai"
    if (!entries.some((entry) => entry.source === source)) continue
    const path = source === "cursor" ? "third_party/" + key : "plugins/" + key
    listings.set(key, { id: key, name: connections[key][0], slug: key, connection: key, kind: "plugins", links: [{ source, url: repo(source, path) }] })
  }
  for (const entry of entries) {
    for (const plugin of entry.plugins ?? []) {
      const current = listings.get(plugin.slug)
      const contents = plugin.path && entry.contents?.[plugin.path]
      const link = { source: plugin.source, url: plugin.url }
      const item: Listing = current ?? { id: plugin.slug, kind: "plugins", slug: plugin.slug, name: plugin.name, links: [] }
      item.links = [...item.links.filter((x) => x.source !== link.source), link]
      item.description ??= plugin.description
      item.category ??= plugin.category
      if (contents && contents.icon) item.icon ??= raw(plugin.source, contents.icon)
      listings.set(item.id, item)
      if (!contents) continue
      for (const file of contents.files) {
        const mcp = file.kind === "mcps"
        const id = mcp ? "mcps/" + item.id : plugin.source + "/" + file.path
        const url = `https://github.com/${plugin.source}/plugins/blob/main/${file.path}`
        const links = [...(listings.get(id)?.links ?? []), { source: plugin.source, url }]
        listings.set(id, {
          id, kind: file.kind, slug: item.slug, parent: item.id, icon: item.icon, links,
          name: mcp || file.kind === "hooks" ? item.name : title(file.name),
          description: mcp ? item.description : undefined,
          connection: mcp ? item.connection : undefined,
          preview: mcp || file.kind === "hooks" ? undefined : raw(plugin.source, file.path),
        })
      }
    }
  }
  for (const item of listings.values()) {
    if (!item.connection || item.kind !== "plugins" || listings.has("mcps/" + item.id)) continue
    const id = "mcps/" + item.id
    listings.set(id, { ...item, id, kind: "mcps", parent: item.id })
  }
  return [...listings.values()]
}

export function filterListings(items: Listing[], kind: Section | "all", search: string, installed: boolean) {
  const query = search.trim().toLowerCase().replace(/[-_]+/g, " ")
  return items.filter((item) => {
    if (kind !== "all" && item.kind !== kind) return false
    if (kind === "all" && !installed && item.kind !== "plugins" && (!query || item.kind === "mcps")) return false
    if (!query) return true
    const haystack = [item.name, item.slug, item.description, item.category, item.kind, item.server].join(" ").toLowerCase().replace(/[-_]+/g, " ")
    return query.split(/\s+/).every((word) => haystack.includes(word))
  }).sort((a, b) => {
    if (!query) return 0
    const rank = (item: Listing) => item.name.toLowerCase() === query ? 0 : item.name.toLowerCase().startsWith(query) ? 1 : 2
    return rank(a) - rank(b)
  })
}
