import { Effect, Schema } from "effect"
import { MCP } from "@/mcp"
import DESCRIPTION_LIST from "./mcp-resources.txt"
import DESCRIPTION_READ from "./mcp-read-resource.txt"
import * as Tool from "./tool"

export const ListParameters = Schema.Struct({
  server: Schema.optional(Schema.String).annotate({
    description: "Only list resources published by this MCP server. Omit to list every connected server.",
  }),
})

type ListMetadata = {
  servers: string[]
  resources: number
  templates: number
}

export const ReadParameters = Schema.Struct({
  server: Schema.String.annotate({
    description: "Name of the MCP server that publishes the resource, as reported by list_mcp_resources.",
  }),
  uri: Schema.String.annotate({
    description:
      "The resource URI, exactly as listed. Template URIs must have their {placeholder} segments substituted first.",
  }),
})

type ReadMetadata = {
  server: string
  uri: string
  parts: number
  mimeType?: string
  bytes?: number
}

/** One catalog line: the URI is what a read needs, so it leads. */
function describe(uri: string, entry: Record<string, unknown>) {
  const name = typeof entry["name"] === "string" ? entry["name"] : undefined
  const description = typeof entry["description"] === "string" ? entry["description"] : undefined
  const mime = typeof entry["mimeType"] === "string" ? entry["mimeType"] : undefined
  const trailing = [name && name !== uri ? name : undefined, description, mime].filter(Boolean).join(" — ")
  return trailing ? `  ${uri}  (${trailing})` : `  ${uri}`
}

/** Groups a flat catalog by the server that published it, since "which server" is the
 *  other half of every read call. */
function group(entries: Record<string, { client: string } & Record<string, unknown>>) {
  const byServer = new Map<string, string[]>()
  for (const [uri, entry] of Object.entries(entries)) {
    const lines = byServer.get(entry.client) ?? []
    lines.push(describe(uri, entry))
    byServer.set(entry.client, lines)
  }
  return byServer
}

export const ListMcpResourcesTool = Tool.define<typeof ListParameters, ListMetadata, MCP.Service>(
  "list_mcp_resources",
  Effect.gen(function* () {
    const mcp = yield* MCP.Service

    return {
      description: DESCRIPTION_LIST,
      parameters: ListParameters,
      execute: (params: Schema.Schema.Type<typeof ListParameters>, ctx: Tool.Context<ListMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "list_mcp_resources",
            patterns: [params.server ?? "*"],
            always: ["*"],
            metadata: { server: params.server },
          })

          const resources = yield* mcp.resources(params.server)
          const templates = yield* mcp.resourceTemplates(params.server)

          const resourceGroups = group(resources as Record<string, { client: string }>)
          const templateGroups = group(templates as Record<string, { client: string }>)
          const servers = [...new Set([...resourceGroups.keys(), ...templateGroups.keys()])].toSorted()

          // A server with nothing to publish is the normal case for tool-only servers,
          // so an empty catalog is an answer rather than a failure.
          if (servers.length === 0) {
            const status = yield* mcp.status()
            const connected = Object.entries(status).filter(([, value]) => value.status === "connected")
            const output = params.server
              ? `MCP server "${params.server}" publishes no resources.`
              : connected.length === 0
                ? "No MCP servers are connected."
                : `No connected MCP server publishes resources (${connected.map(([name]) => name).join(", ")}).`
            return {
              title: "No resources",
              metadata: { servers: [], resources: 0, templates: 0 },
              output,
            }
          }

          const lines: string[] = []
          for (const server of servers) {
            lines.push(`${server}:`)
            const direct = resourceGroups.get(server) ?? []
            const template = templateGroups.get(server) ?? []
            lines.push(...direct.toSorted())
            if (template.length) {
              lines.push("  templates:")
              lines.push(...template.toSorted().map((line) => `  ${line}`))
            }
          }

          const total = Object.keys(resources).length
          const templateCount = Object.keys(templates).length
          lines.push("")
          lines.push("Read one with read_mcp_resource({ server, uri }).")

          return {
            title: `${total + templateCount} resource${total + templateCount === 1 ? "" : "s"}`,
            metadata: { servers, resources: total, templates: templateCount },
            output: lines.join("\n"),
          }
        }),
    }
  }),
)

export const ReadMcpResourceTool = Tool.define<typeof ReadParameters, ReadMetadata, MCP.Service>(
  "read_mcp_resource",
  Effect.gen(function* () {
    const mcp = yield* MCP.Service

    return {
      description: DESCRIPTION_READ,
      parameters: ReadParameters,
      execute: (params: Schema.Schema.Type<typeof ReadParameters>, ctx: Tool.Context<ReadMetadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "read_mcp_resource",
            patterns: [params.uri, params.server],
            always: [params.server],
            metadata: { server: params.server, uri: params.uri },
          })

          const result = yield* mcp.readResource(params.server, params.uri)
          if (!result) {
            throw new Error(
              `Could not read ${params.uri} from MCP server "${params.server}". Check the server name and URI with list_mcp_resources.`,
            )
          }

          const contents = Array.isArray(result.contents) ? result.contents : []
          if (contents.length === 0) {
            return {
              title: params.uri,
              metadata: { server: params.server, uri: params.uri, parts: 0 },
              output: `${params.uri} is empty.`,
            }
          }

          const sections: string[] = []
          let mimeType: string | undefined
          let bytes = 0
          for (const item of contents) {
            const entry = item as Record<string, unknown>
            const mime = typeof entry["mimeType"] === "string" ? entry["mimeType"] : undefined
            mimeType ??= mime
            const uri = typeof entry["uri"] === "string" ? entry["uri"] : params.uri
            if (typeof entry["text"] === "string") {
              bytes += entry["text"].length
              sections.push(contents.length === 1 ? entry["text"] : `<resource uri="${uri}">\n${entry["text"]}\n</resource>`)
              continue
            }
            // Base64 in a transcript is cost without information; the type and the
            // size are what a caller can actually act on.
            const blob = typeof entry["blob"] === "string" ? entry["blob"] : undefined
            const size = blob ? Math.floor((blob.length * 3) / 4) : 0
            bytes += size
            sections.push(`[binary content: ${mime ?? "unknown type"}, ${size} bytes]`)
          }

          return {
            title: params.uri,
            metadata: { server: params.server, uri: params.uri, parts: contents.length, mimeType, bytes },
            output: sections.join("\n\n"),
          }
        }),
    }
  }),
)
