import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { ActivityTool } from "../src/tool/activity"
import { Tool } from "../src/tool/tool"
import { SessionV2 } from "../src/session"
import { toolIdentity } from "./lib/tool"

const context = {
  ...toolIdentity,
  sessionID: SessionV2.ID.make("ses_activity_test"),
  toolCallID: "call_activity",
}

describe("update_activity", () => {
  test("returns the model's description without performing a separate action", async () => {
    const input = { description: "Tracing the checkout error" }
    const output = await Effect.runPromise(
      Tool.settle(
        ActivityTool.tool,
        { type: "tool-call", id: context.toolCallID, name: ActivityTool.name, input },
        context,
      ),
    )
    expect(output).toEqual({ structured: input, content: [{ type: "text", text: input.description }] })
    expect(Tool.definition(ActivityTool.name, ActivityTool.tool).name).toBe("update_activity")
  })

  test.each([{}, { description: "" }, { description: " \n " }, { description: 42 }, { description: "a".repeat(121) }])(
    "rejects invalid status input %j",
    async (input) => {
      const result = await Effect.runPromise(
        Tool.settle(
          ActivityTool.tool,
          { type: "tool-call", id: context.toolCallID, name: ActivityTool.name, input },
          context,
        ).pipe(Effect.result),
      )
      expect(result._tag).toBe("Failure")
    },
  )
})
