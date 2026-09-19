import { Effect } from "effect"
import { ActivityTool } from "@trapgaint-ai/core/tool/activity"
import { define } from "./tool"

export const UpdateActivityTool = define<typeof ActivityTool.Input, Record<string, never>, never>(
  ActivityTool.name,
  Effect.succeed({
    description: ActivityTool.description,
    parameters: ActivityTool.Input,
    execute: (input) => Effect.succeed({ title: input.description, output: input.description, metadata: {} }),
  }),
)
