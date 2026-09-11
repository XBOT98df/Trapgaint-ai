import { Effect, Schema } from "effect"
import { SessionV1 } from "@trapgaint-ai/core/v1/session"
import type { ModelV2 } from "@trapgaint-ai/core/model"
import type { ProviderV2 } from "@trapgaint-ai/core/provider"
import { SessionCompaction } from "@/session/compaction"
import DESCRIPTION from "./new-context-window.txt"
import * as Tool from "./tool"

export const Parameters = Schema.Struct({
  reason: Schema.optional(Schema.String).annotate({
    description: "Why a fresh window is needed now, in a sentence. Recorded for the user.",
  }),
})

type Metadata = {
  requested: boolean
  reason?: string
  messages: number
}

/** The model the turn is running on. `ctx.extra.model` is the resolved record the
 *  request was built with; the transcript is the fallback for callers that do not
 *  set it. */
function currentModel(ctx: Tool.Context): { providerID: ProviderV2.ID; modelID: ModelV2.ID } | undefined {
  const extra = ctx.extra?.["model"]
  if (extra && typeof extra === "object" && "id" in extra && "providerID" in extra) {
    const model = extra as { id: string; providerID: string }
    return { providerID: model.providerID as ProviderV2.ID, modelID: model.id as ModelV2.ID }
  }
  for (let i = ctx.messages.length - 1; i >= 0; i--) {
    const info = ctx.messages[i]?.info
    if (info?.role !== "assistant") continue
    return { providerID: info.providerID as ProviderV2.ID, modelID: info.modelID as ModelV2.ID }
  }
  return undefined
}

function alreadyPending(messages: SessionV1.WithParts[]) {
  const last = messages.at(-1)
  return last?.parts.some((part) => part.type === "compaction") === true
}

export const NewContextWindowTool = Tool.define<typeof Parameters, Metadata, SessionCompaction.Service>(
  "new_context_window",
  Effect.gen(function* () {
    const compaction = yield* SessionCompaction.Service

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          yield* ctx.ask({
            permission: "new_context_window",
            patterns: ["*"],
            always: ["*"],
            metadata: { reason: params.reason },
          })

          if (alreadyPending(ctx.messages)) {
            return {
              title: "Already queued",
              metadata: { requested: false, reason: params.reason, messages: ctx.messages.length },
              output: "A compaction is already queued for this session. Finish this step and it will run.",
            }
          }

          const model = currentModel(ctx)
          if (!model) {
            throw new Error("No model has run in this session yet, so there is nothing to summarize.")
          }

          yield* compaction.create({
            sessionID: ctx.sessionID,
            agent: ctx.agent,
            model,
            auto: false,
          })

          return {
            title: params.reason ? `Compacting — ${params.reason}` : "Compacting",
            metadata: { requested: true, reason: params.reason, messages: ctx.messages.length },
            output: [
              "Compaction is queued and runs as soon as this step ends.",
              `${ctx.messages.length} message${ctx.messages.length === 1 ? "" : "s"} will be replaced by a summary, and you will continue from it.`,
              "",
              "Write anything you must not lose into a file or a memory before you finish this step — the transcript itself is what gets summarized.",
            ].join("\n"),
          }
        }),
    }
  }),
)
