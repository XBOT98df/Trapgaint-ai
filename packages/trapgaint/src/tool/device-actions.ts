import { Effect, Schema } from "effect"
import { Tool } from "./tool"

const pdf = Schema.Struct({
  title: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(120)),
  content: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(60_000)).annotate({
    description: "Complete plain text of the document. Use line breaks for paragraphs and omit the title.",
  }),
})

const alarm = Schema.Struct({
  hour: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 23 })),
  minute: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 59 })),
  label: Schema.optional(Schema.String.check(Schema.isMaxLength(120))),
})

// The host renders a reviewable action from the completed call. Replaying a conversation
// must never create a document or launch another application on its own.
export const CreatePdfTool = Tool.define(
  "create_pdf",
  Effect.succeed({
    description:
      "Prepare a PDF document for the user to save from chat. Supply the complete document directly. No shell, package installation or file path is needed. The user chooses where to save it.",
    parameters: pdf,
    execute: (input: typeof pdf.Type, ctx: Tool.Context) =>
      Effect.gen(function* () {
        yield* ctx.ask({ permission: "create_pdf", patterns: ["*"], always: ["*"], metadata: { title: input.title } })
        return {
          title: input.title,
          metadata: { action: "create_pdf" },
          output:
            "The document is ready in chat. Tell the user to tap Save PDF and choose a location. No file has been saved yet.",
        }
      }),
  }),
)

export const SetAlarmTool = Tool.define(
  "set_alarm",
  Effect.succeed({
    description:
      "Prepare an Android Clock alarm for the next occurrence of a local time in 24-hour format. Ask for missing or ambiguous time details first. The user opens Clock from chat. This does not support specific dates or repeating alarms.",
    parameters: alarm,
    execute: (input: typeof alarm.Type, ctx: Tool.Context) =>
      Effect.gen(function* () {
        const time = [input.hour, input.minute].map((n) => String(n).padStart(2, "0")).join(":")
        yield* ctx.ask({ permission: "set_alarm", patterns: ["*"], always: ["*"], metadata: { time } })
        return {
          title: time,
          metadata: { action: "set_alarm" },
          output: `Alarm for ${time} is ready for review. Ask the user to tap Open Clock and verify it in Clock. Do not claim it is set.`,
        }
      }),
  }),
)
