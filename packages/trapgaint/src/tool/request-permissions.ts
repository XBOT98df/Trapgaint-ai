import { Cause, Effect, Exit, Schema } from "effect"
import { PermissionV1 } from "@trapgaint-ai/core/v1/permission"
import DESCRIPTION from "./request-permissions.txt"
import * as Tool from "./tool"

const id = "request_permissions"

/**
 * Bounds on one call, because what this tool spends is the user's attention: every
 * entry is a prompt somebody has to read and answer, and a model that asks for twenty
 * things at once has stopped asking and started demanding.
 */
const MAX_ENTRIES = 10
const MAX_PATTERNS = 20

export const Parameters = Schema.Struct({
  permissions: Schema.Array(
    Schema.Struct({
      permission: Schema.String.annotate({
        description:
          'The capability to ask for, named the way the tool that needs it is: "bash", "edit", "read", "webfetch", or the id of any other tool.',
      }),
      patterns: Schema.optional(Schema.Array(Schema.String)).annotate({
        description:
          'What it should cover, as patterns that permission understands -- "git push *" for bash, "src/**" for edit. Omit to ask for the whole permission.',
      }),
    }),
  ).annotate({
    description: "One entry per permission you need. Ask only for what the work in front of you actually requires.",
  }),
  reason: Schema.optional(Schema.String).annotate({
    description: "One concrete line on why you need this, shown to the user alongside the request.",
  }),
})

type Metadata = {
  requested: number
  granted: string[]
  refused: string[]
  blocked: string[]
}

/** "bash: git push *, npm test" -- one requested permission, as the result names it. */
function label(permission: string, patterns: readonly string[]) {
  return `${permission}: ${patterns.join(", ")}`
}

/**
 * Two entries naming the same permission would be two prompts for one decision, so they
 * collapse into one -- keeping the order the call listed them in, which is the order the
 * model thought about them. An entry with no patterns means the whole permission.
 */
function collapse(entries: readonly { permission: string; patterns?: readonly string[] }[]) {
  const merged = new Map<string, string[]>()
  for (const entry of entries) {
    const permission = entry.permission.trim()
    if (!permission) throw new Error('Every entry needs a permission name, for example "bash" or "edit".')
    const patterns = (entry.patterns ?? []).map((pattern) => pattern.trim()).filter(Boolean)
    const existing = merged.get(permission) ?? []
    for (const pattern of patterns.length ? patterns : ["*"]) if (!existing.includes(pattern)) existing.push(pattern)
    merged.set(permission, existing)
  }
  return [...merged].map(([permission, patterns]) => ({ permission, patterns }))
}

export const RequestPermissionsTool = Tool.define<typeof Parameters, Metadata, never>(
  id,
  Effect.succeed({
    description: DESCRIPTION,
    parameters: Parameters,
    execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const entries = collapse(params.permissions)
        if (entries.length === 0) throw new Error("Pass at least one permission to request.")
        if (entries.length > MAX_ENTRIES)
          throw new Error(
            `Request at most ${MAX_ENTRIES} permissions in one call -- ask for what the current step needs.`,
          )
        for (const entry of entries)
          if (entry.patterns.length > MAX_PATTERNS)
            throw new Error(
              `${entry.permission} lists ${entry.patterns.length} patterns; use at most ${MAX_PATTERNS}, or one wildcard that covers them.`,
            )

        // The user may sit on these prompts for a while, so name the tool call before the
        // first one rather than leaving an untitled row on screen until every answer is in.
        yield* ctx.metadata({ title: entries.map((entry) => entry.permission).join(", ") })

        const granted: string[] = []
        const refused: string[] = []
        const blocked: string[] = []
        for (const entry of entries) {
          /**
           * `always: patterns` is the point of the call: a bare ask would cover this one
           * request and stop the next command all over again, and the caller is here
           * precisely to stop that. Whether it sticks is still the user's choice -- only
           * the "always" reply records a rule, "once" clears just this ask.
           */
          const exit = yield* Effect.exit(
            ctx.ask({
              permission: entry.permission,
              patterns: entry.patterns,
              always: entry.patterns,
              metadata: { requested: true, ...(params.reason ? { reason: params.reason } : {}) },
            }),
          )
          if (Exit.isSuccess(exit)) {
            granted.push(label(entry.permission, entry.patterns))
            continue
          }
          /**
           * A refusal is this tool working, not failing. `session/tools.ts` sends
           * permission errors through `Effect.orDie`, so they land here as defects; the
           * caller asked a question and got an answer, and what it does next depends on
           * which answer, so each one is reported instead of ending the call.
           */
          const error = Cause.squash(exit.cause)
          if (error instanceof PermissionV1.DeniedError) {
            blocked.push(label(entry.permission, entry.patterns))
            continue
          }
          if (error instanceof PermissionV1.CorrectedError) {
            refused.push(`${label(entry.permission, entry.patterns)} -- ${error.feedback}`)
            continue
          }
          if (error instanceof PermissionV1.RejectedError) {
            refused.push(label(entry.permission, entry.patterns))
            continue
          }
          throw error instanceof Error ? error : new Error(String(error))
        }

        const lines = [
          granted.length ? ["Granted:", ...granted.map((item) => `- ${item}`)].join("\n") : undefined,
          refused.length
            ? ["Not granted, the user declined:", ...refused.map((item) => `- ${item}`)].join("\n")
            : undefined,
          blocked.length
            ? [
                "Not granted, the user's configuration denies these and this tool cannot override it:",
                ...blocked.map((item) => `- ${item}`),
              ].join("\n")
            : undefined,
          granted.length
            ? "A grant lasts beyond this call only if the user chose the always option, so a later call may still ask. That is expected -- do not request it again."
            : undefined,
          refused.length || blocked.length
            ? "Do not retry what was refused. Take an approach that does not need it, or tell the user in your reply what you cannot do without it."
            : undefined,
        ].filter((line): line is string => line !== undefined)

        return {
          title: `${granted.length}/${entries.length} granted`,
          metadata: { requested: entries.length, granted, refused, blocked },
          output: lines.join("\n\n"),
        }
      }),
  }),
)
