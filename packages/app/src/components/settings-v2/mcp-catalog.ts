import type { McpLocalConfig, McpRemoteConfig } from "@trapgaint-ai/sdk/v2/client"

export type McpCatalogEntry = {
  /** Stable id used as the default config key. */
  id: string
  /** Short human label for the quick-add chip. */
  label: string
  /** One-line description of what the server does. */
  description: string
  config: McpLocalConfig | McpRemoteConfig
}

export type PluginCatalogCategory =
  | "featured"
  | "productivity"
  | "development"
  | "research"
  | "communication"
  | "data"
  | "browser"

export type PluginCatalogEntry = McpCatalogEntry & {
  name: string
  category: PluginCatalogCategory
  featured?: boolean
  visibility: "public" | "personal"
  source: "mcp"
  icon: string
}

export type PluginBundleEntry = {
  id: string
  name: string
  description: string
  category: PluginCatalogCategory
  featured?: boolean
  visibility: "public" | "personal"
  source: "bundle"
  package: string
  icon: string
}

// A small curated set of widely-used MCP servers, mirroring the "bundled
// catalog" pattern Codex uses. Each entry pre-fills the add dialog; the user
// still reviews and saves it, so nothing is enabled behind their back. Servers
// that need a secret ship with a placeholder env var the user fills in.
export const MCP_CATALOG: McpCatalogEntry[] = [
  {
    id: "filesystem",
    label: "Filesystem",
    description: "Read and write files in a directory you allow.",
    config: {
      type: "local",
      command: ["npx", "-y", "@modelcontextprotocol/server-filesystem", "."],
      enabled: true,
    },
  },
  {
    id: "git",
    label: "Git",
    description: "Inspect and operate on a local git repository.",
    config: {
      type: "local",
      command: ["uvx", "mcp-server-git"],
      enabled: true,
    },
  },
  {
    id: "github",
    label: "GitHub",
    description: "Query issues, pull requests, and repositories.",
    config: {
      type: "local",
      command: ["npx", "-y", "@modelcontextprotocol/server-github"],
      environment: { GITHUB_PERSONAL_ACCESS_TOKEN: "" },
      enabled: true,
    },
  },
  {
    id: "fetch",
    label: "Fetch",
    description: "Fetch a URL and return its content for the model.",
    config: {
      type: "local",
      command: ["uvx", "mcp-server-fetch"],
      enabled: true,
    },
  },
  {
    id: "memory",
    label: "Memory",
    description: "A persistent knowledge graph the agent can recall.",
    config: {
      type: "local",
      command: ["npx", "-y", "@modelcontextprotocol/server-memory"],
      enabled: true,
    },
  },
  {
    id: "sequential-thinking",
    label: "Sequential Thinking",
    description: "Structured step-by-step reasoning tool.",
    config: {
      type: "local",
      command: ["npx", "-y", "@modelcontextprotocol/server-sequential-thinking"],
      enabled: true,
    },
  },
  {
    id: "context7",
    label: "Context7",
    description: "Up-to-date library and framework documentation.",
    config: {
      type: "remote",
      url: "https://mcp.context7.com/mcp",
      enabled: true,
    },
  },
  {
    id: "playwright",
    label: "Playwright",
    description: "Drive a browser to navigate, click, and read pages.",
    config: {
      type: "local",
      command: ["npx", "-y", "@playwright/mcp@latest"],
      enabled: true,
    },
  },
  {
    id: "postgres",
    label: "Postgres",
    description: "Run read-only queries against a Postgres database.",
    config: {
      type: "local",
      command: ["npx", "-y", "@modelcontextprotocol/server-postgres", "postgresql://localhost/mydb"],
      enabled: true,
    },
  },
  {
    id: "brave-search",
    label: "Brave Search",
    description: "Web search through the Brave Search API.",
    config: {
      type: "local",
      command: ["npx", "-y", "@modelcontextprotocol/server-brave-search"],
      environment: { BRAVE_API_KEY: "" },
      enabled: true,
    },
  },
  {
    id: "slack",
    label: "Slack",
    description: "Read and post messages in a Slack workspace.",
    config: {
      type: "local",
      command: ["npx", "-y", "@modelcontextprotocol/server-slack"],
      environment: { SLACK_BOT_TOKEN: "", SLACK_TEAM_ID: "" },
      enabled: true,
    },
  },
]

export const PLUGIN_CATALOG: Array<PluginCatalogEntry | PluginBundleEntry> = MCP_CATALOG.map((entry) => ({
  ...entry,
  name: entry.label,
  category: categoryFor(entry.id),
  featured: ["filesystem", "github", "fetch", "playwright"].includes(entry.id),
  visibility: "public",
  source: "mcp",
  icon: iconFor(entry.id),
}))

// Bundle packages are intentionally supplied by the user through the add flow.
// The catalog must not advertise packages that are not published by TrapGaint.
export const BUNDLE_CATALOG: PluginBundleEntry[] = []

function categoryFor(id: string): PluginCatalogCategory {
  if (["filesystem", "git", "github"].includes(id)) return "development"
  if (["fetch", "context7", "brave-search", "sequential-thinking"].includes(id)) return "research"
  if (["slack"].includes(id)) return "communication"
  if (["postgres"].includes(id)) return "data"
  if (["playwright"].includes(id)) return "browser"
  return "productivity"
}

function iconFor(id: string) {
  if (id === "github" || id === "git") return "branch"
  if (id === "playwright") return "workspace"
  if (id === "slack") return "notification"
  if (id === "postgres") return "custom"
  if (id === "brave-search" || id === "fetch" || id === "context7") return "magnifying-glass"
  if (id === "memory") return "brain"
  return "custom"
}
