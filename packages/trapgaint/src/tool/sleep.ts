import { Effect, Schema } from "effect"
import DESCRIPTION from "./sleep.txt"
import * as Tool from "./tool"

const MAX_SECONDS = 120

export const Parameters = Schema.Struct({
  seconds: Schema.Number.annotate({
    description: `How long to wait, in seconds. Must be greater than 0 and at most ${MAX_SECONDS}. Prefer several short waits with a real check between them over one long one.`,
  }),
  reason: Schema.optional(Schema.String).annotate({
    description: "What you are waiting for, in a few words. Shown to the user while the wait runs.",
  }),
})

type Metadata = {
  requested: number
  waited: number
  aborted: boolean
  reason?: string
}

function format(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds * 10) / 10}s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds - minutes * 60)
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`
}

export const SleepTool = Tool.define<typeof Parameters, Metadata, never>(
  "sleep",
  Effect.succeed({
    description: DESCRIPTION,
    parameters: Parameters,
    execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        if (!Number.isFinite(params.seconds) || params.seconds <= 0) {
          throw new Error("seconds must be a finite number greater than 0")
        }
        const seconds = Math.min(params.seconds, MAX_SECONDS)
        const clamped = seconds !== params.seconds

        yield* ctx.ask({
          permission: "sleep",
          patterns: ["*"],
          always: ["*"],
          metadata: { seconds, reason: params.reason },
        })

        yield* ctx.metadata({
          title: params.reason ? `${format(seconds)} - ${params.reason}` : format(seconds),
          metadata: { requested: params.seconds, waited: 0, aborted: false, reason: params.reason },
        })

        // A cancelled turn should stop waiting immediately rather than hold the
        // tool call open for the rest of the requested window.
        const abort = Effect.callback<void>((resume) => {
          if (ctx.abort.aborted) return resume(Effect.void)
          const handler = () => resume(Effect.void)
          ctx.abort.addEventListener("abort", handler, { once: true })
          return Effect.sync(() => ctx.abort.removeEventListener("abort", handler))
        })

        const start = Date.now()
        yield* Effect.raceFirst(Effect.sleep(`${Math.round(seconds * 1000)} millis`), abort)
        const waited = (Date.now() - start) / 1000
        const aborted = ctx.abort.aborted

        const output = [
          aborted
            ? `Wait interrupted after ${format(waited)} of ${format(seconds)}.`
            : `Waited ${format(seconds)}.`,
          clamped ? `Requested ${format(params.seconds)}, clamped to the ${MAX_SECONDS}s maximum.` : undefined,
          params.reason ? `Reason: ${params.reason}` : undefined,
          aborted ? undefined : "Re-check the thing you were waiting for before assuming it is ready.",
        ].filter(Boolean)

        return {
          title: format(waited),
          metadata: { requested: params.seconds, waited, aborted, reason: params.reason },
          output: output.join("\n"),
        }
      }),
  }),
)
