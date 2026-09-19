import { Effect, Schema } from "effect"
import DESCRIPTION from "./current-time.txt"
import * as Tool from "./tool"

export const Parameters = Schema.Struct({
  timezone: Schema.optional(Schema.String).annotate({
    description:
      'IANA timezone name to report alongside local and UTC time, for example "America/New_York" or "Asia/Kolkata". Omit for local time only.',
  }),
})

type Metadata = {
  iso: string
  epoch: number
  timezone: string
  requested?: string
  elapsed?: number
}

/** "2h 14m" -- long enough to be useful, short enough for a row title. */
function duration(ms: number) {
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const restMinutes = minutes - hours * 60
  if (hours < 24) return restMinutes ? `${hours}h ${restMinutes}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  const restHours = hours - days * 24
  return restHours ? `${days}d ${restHours}h` : `${days}d`
}

function human(date: Date, timeZone?: string) {
  return date.toLocaleString("en-US", {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
  })
}

/** Where the session actually started, which is the first message it kept. */
function sessionStart(messages: Tool.Context["messages"]) {
  const created = messages[0]?.info.time.created
  return typeof created === "number" ? created : undefined
}

export const CurrentTimeTool = Tool.define<typeof Parameters, Metadata, never>(
  "current_time",
  Effect.succeed({
    description: DESCRIPTION,
    parameters: Parameters,
    execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        yield* ctx.ask({
          permission: "current_time",
          patterns: ["*"],
          always: ["*"],
          metadata: {},
        })

        const now = new Date()
        const local = Intl.DateTimeFormat().resolvedOptions().timeZone

        // A bad zone name should read as a fixable mistake, not as a crash.
        let requested: string | undefined
        if (params.timezone) {
          try {
            human(now, params.timezone)
            requested = params.timezone
          } catch {
            throw new Error(
              `Unknown timezone: ${params.timezone}. Use an IANA name such as America/New_York, Europe/Berlin, or UTC.`,
            )
          }
        }

        const start = sessionStart(ctx.messages)
        const elapsed = start === undefined ? undefined : Math.max(0, now.getTime() - start)

        const lines = [
          `Local: ${human(now)} (${local})`,
          `UTC: ${human(now, "UTC")}`,
          requested && requested !== local && requested !== "UTC" ? `${requested}: ${human(now, requested)}` : undefined,
          `ISO 8601: ${now.toISOString()}`,
          elapsed === undefined
            ? undefined
            : `This session started ${duration(elapsed)} ago (${human(new Date(start!))}).`,
        ].filter(Boolean)

        return {
          title: human(now, requested),
          metadata: {
            iso: now.toISOString(),
            epoch: Math.floor(now.getTime() / 1000),
            timezone: local,
            requested,
            elapsed,
          },
          output: lines.join("\n"),
        }
      }),
  }),
)
