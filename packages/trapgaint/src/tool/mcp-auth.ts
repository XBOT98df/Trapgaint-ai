import { Effect, Schema } from "effect"
import { MCP } from "@/mcp"
import DESCRIPTION from "./mcp-auth.txt"
import * as Tool from "./tool"

export const Parameters = Schema.Struct({
  action: Schema.Literals(["status", "login", "finish", "logout"]).annotate({
    description:
      'What to do: "status" to report stored tokens, "login" to get an authorization URL, "finish" to redeem the code from that URL, "logout" to delete the stored token.',
  }),
  server: Schema.optional(Schema.String).annotate({
    description: 'MCP server name. Required for every action except "status", which reports all servers when omitted.',
  }),
  code: Schema.optional(Schema.String).annotate({
    description: 'The authorization code the redirect carried. Required for action "finish".',
  }),
})

type Metadata = {
  action: string
  server?: string
  status?: string
  authorizationUrl?: string
}

/** Reads as a sentence in the transcript, which is where this ends up being read. */
function say(server: string, auth: MCP.AuthStatus, supported: boolean, stored: boolean) {
  if (!supported) return `${server}: does not use OAuth`
  if (auth === "authenticated") return `${server}: signed in`
  if (auth === "expired") return `${server}: token expired — run login again`
  if (stored) return `${server}: token stored but not usable — run login again`
  return `${server}: not signed in`
}

export const McpAuthTool = Tool.define<typeof Parameters, Metadata, MCP.Service>(
  "mcp_auth",
  Effect.gen(function* () {
    const mcp = yield* MCP.Service

    const named = Effect.fnUntraced(function* (params: Schema.Schema.Type<typeof Parameters>) {
      if (!params.server) throw new Error(`action "${params.action}" needs a server name`)
      const status = yield* mcp.status()
      if (!(params.server in status)) {
        throw new Error(
          `Unknown MCP server: ${params.server}. Configured servers: ${Object.keys(status).join(", ") || "none"}`,
        )
      }
      return params.server
    })

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "mcp_auth",
            patterns: [`${params.action}:${params.server ?? "*"}`, params.server ?? "*"],
            always: [`${params.action}:*`],
            metadata: { action: params.action, server: params.server },
          })

          if (params.action === "status") {
            const status = yield* mcp.status()
            const names = params.server ? [yield* named(params)] : Object.keys(status).toSorted()
            if (names.length === 0) {
              return {
                title: "No MCP servers",
                metadata: { action: params.action },
                output: "No MCP servers are configured.",
              }
            }
            const lines = yield* Effect.forEach(names, (name) =>
              Effect.gen(function* () {
                const supported = yield* mcp.supportsOAuth(name).pipe(Effect.catch(() => Effect.succeed(false)))
                const stored = yield* mcp.hasStoredTokens(name)
                const auth = yield* mcp.getAuthStatus(name)
                return say(name, auth, supported, stored)
              }),
            )
            return {
              title: params.server ?? `${names.length} server${names.length === 1 ? "" : "s"}`,
              metadata: {
                action: params.action,
                server: params.server,
                status: params.server ? yield* mcp.getAuthStatus(params.server) : undefined,
              },
              output: lines.join("\n"),
            }
          }

          const server = yield* named(params)

          if (params.action === "login") {
            const supported = yield* mcp.supportsOAuth(server).pipe(Effect.catch(() => Effect.succeed(false)))
            if (!supported) throw new Error(`MCP server "${server}" does not use OAuth, so there is nothing to sign in to.`)
            const started = yield* mcp
              .startAuth(server)
              .pipe(Effect.mapError((cause) => new Error(`Could not start sign-in for "${server}": ${cause}`)))
            return {
              title: `Sign in to ${server}`,
              metadata: { action: params.action, server, authorizationUrl: started.authorizationUrl },
              output: [
                `Ask the user to open this URL and approve access to ${server}:`,
                started.authorizationUrl,
                "",
                `Then call mcp_auth({ action: "finish", server: "${server}", code: "<code from the redirect>" }).`,
              ].join("\n"),
            }
          }

          if (params.action === "finish") {
            if (!params.code) throw new Error('action "finish" needs the authorization code from the redirect')
            const status = yield* mcp
              .finishAuth(server, params.code)
              .pipe(Effect.mapError((cause) => new Error(`Could not finish sign-in for "${server}": ${cause}`)))
            return {
              title: `${server}: ${status.status}`,
              metadata: { action: params.action, server, status: status.status },
              output:
                status.status === "connected"
                  ? `Signed in to ${server}. Its tools and resources are available now.`
                  : `${server} reports "${status.status}" after sign-in.`,
            }
          }

          yield* mcp.removeAuth(server)
          return {
            title: `Signed out of ${server}`,
            metadata: { action: params.action, server, status: "not_authenticated" },
            output: `Deleted the stored token for ${server}. Its tools stay unavailable until someone signs in again.`,
          }
        }).pipe(Effect.orDie),
    }
  }),
)
