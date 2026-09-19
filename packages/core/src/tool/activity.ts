export * as ActivityTool from "./activity"

import { Effect, Layer, Schema } from "effect"
import { makeLocationNode } from "../effect/app-node"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"

export const name = "update_activity"

export const description =
  "Set the short status beside the activity indicator. Call at the start of a task and whenever your work changes " +
  "between investigating, debugging, reading, searching, planning, editing, testing, or reviewing. " +
  "Write a specific present-tense phrase in the user's language, ideally 3–10 words: " +
  "'Tracing the checkout error', 'Updating the login form', or 'Checking the authentication tests'. " +
  "Describe the work you are actually doing, without claiming an unverified result. " +
  "Use plain text, not reasoning, commands, secrets, or generic filler. " +
  "Update only when the activity changes; batch with the related tool calls when possible. " +
  "This only changes the status display and does not perform the work or replace progress messages."

export const Input = Schema.Struct({
  description: Schema.String.check(Schema.isPattern(/\S/), Schema.isMaxLength(120)).annotate({
    description: "A short, specific, user-facing description of your current activity (at most 120 characters).",
  }),
})

export const tool = Tool.make({
  description,
  input: Input,
  output: Input,
  // The runner already persists tool input. No separate mutable session state is needed.
  execute: (input) => Effect.succeed(input),
  toModelOutput: ({ output }) => [{ type: "text", text: output.description }],
})

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    yield* tools.register({ [name]: tool }).pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({ name: "tool/activity", layer, deps: [ToolRegistry.node] })
