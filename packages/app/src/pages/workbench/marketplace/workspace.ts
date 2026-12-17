import type { McpServer } from "@trapgaint-ai/client/promise"
import type { Config } from "@trapgaint-ai/sdk/v2/client"
import type { ServerSDK } from "@/context/server-sdk"
import { toggleMcp } from "@/context/global-sync/mcp"
import { connections, curated, type Connection, type Listing, type Section } from "./catalog"

type Status = McpServer["status"]
export type Servers = Record<string, Status>

// A user-defined server can have any name. Match configured servers by URL and keep runtime additions in their own namespace.
export function linkedServer(key: Connection, config: Config, servers: Servers) {
  const url = connections[key][1]
  const existing = Object.entries(config.mcp ?? {}).find(([, value]) =>
    "type" in value && value.type === "remote" && value.url.replace(/\/$/, "") === url.replace(/\/$/, ""),
  )
  const name = existing?.[0] ?? "marketplace_" + key.replaceAll("-", "_")
  const conflict = !existing && Object.hasOwn(config.mcp ?? {}, name)
  return { name, url, conflict, status: conflict || !Object.hasOwn(servers, name) ? undefined : servers[name] }
}

export function installedListings(input: {
  config: Config
  servers: Servers
  skills: { name: string; description?: string }[]
  agents: { name: string; description?: string; mode: string; hidden?: boolean }[]
  commands: { name: string; description?: string }[]
  plugins: string[]
}) {
  const items = new Map<string, Listing>()
  const add = (kind: Section, name: string, fields?: Partial<Listing>) => {
    const id = "local/" + kind + "/" + name
    items.set(id, { id, kind, name, slug: name, links: [], ...fields })
  }
  for (const plugin of input.config.plugin ?? []) add("plugins", Array.isArray(plugin) ? plugin[0] : plugin)
  for (const plugin of input.plugins) add("plugins", plugin)
  const keys = new Map(curated.flatMap((key) => {
    const linked = linkedServer(key, input.config, input.servers)
    return linked.conflict ? [] : [[linked.name, key] as const]
  }))
  for (const name of new Set([...Object.keys(input.config.mcp ?? {}), ...Object.keys(input.servers)])) {
    const key = keys.get(name)
    add("mcps", name, { server: name, connection: key, name: key ? connections[key][0] : name })
  }
  for (const skill of input.skills) add("skills", skill.name, { description: skill.description, prompt: "/" + skill.name + " " })
  for (const [name, value] of Object.entries(input.config.agent ?? {})) {
    if (!value?.hidden && value?.mode !== "primary") add("subagents", name, { description: value?.description })
  }
  for (const agent of input.agents) {
    if (!agent.hidden && agent.mode === "subagent") add("subagents", agent.name, { description: agent.description })
  }
  for (const rule of input.config.instructions ?? []) add("rules", rule)
  for (const [name, value] of Object.entries(input.config.command ?? {})) {
    add("commands", name, { description: value.description, prompt: "/" + name + " " })
  }
  for (const command of input.commands) add("commands", command.name, { description: command.description, prompt: "/" + command.name + " " })
  return [...items.values()]
}

export async function changeConnection(input: {
  sdk: ServerSDK
  directory: string
  name: string
  connection?: Connection
  status?: Status["status"]
  refresh: () => Promise<void>
}) {
  const sdk = input.sdk
  const directory = input.directory
  const name = input.name
  const target = { server: name, location: { directory } }
  const legacy = (await sdk.protocol) === "v1"
  const client = sdk.createClient({ directory, throwOnError: true })
  if (!input.status) {
    if (!input.connection) throw new Error("Missing connection")
    const config = { type: "remote" as const, url: connections[input.connection][1] }
    if (legacy) await client.mcp.add({ name, config })
    if (!legacy) await sdk.api.mcp.add({ ...target, config })
    await input.refresh()
    return
  }
  await toggleMcp({
    status: input.status,
    connect: async () => {
      if (legacy) await client.mcp.connect({ name })
      if (!legacy) await sdk.api.mcp.connect(target)
    },
    disconnect: async () => {
      if (legacy) await client.mcp.disconnect({ name })
      if (!legacy) await sdk.api.mcp.disconnect(target)
    },
    authenticate: async () => {
      await client.mcp.auth.authenticate({ name })
    },
    refresh: input.refresh,
  })
}
