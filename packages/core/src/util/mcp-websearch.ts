import { Effect, Schema } from "effect"

const decode = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Union([
      Schema.Struct({ error: Schema.Unknown }),
      Schema.Struct({ method: Schema.String }),
      Schema.Struct({
        result: Schema.Struct({
          isError: Schema.optional(Schema.Boolean),
          content: Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) })),
        }),
      }),
    ]),
  ),
)

/** Both search backends can return a JSON-RPC result directly or stream progress events before it. */
export const parseResponse = Effect.fn("McpWebSearch.parseResponse")(function* (body: string) {
  const trimmed = body.trim()
  const frames = trimmed.startsWith("{")
    ? [trimmed]
    : trimmed.split(/\r?\n\r?\n/).map((frame) =>
        frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .filter((line) => line !== "[DONE]")
          .join("\n"),
      )
  for (const frame of frames) {
    if (!frame.startsWith("{")) continue
    const message = yield* decode(frame).pipe(Effect.mapError(() => new Error("Invalid search response")))
    if ("method" in message) continue
    if ("error" in message || message.result.isError) return yield* Effect.fail(new Error("Search provider failed"))
    const results = message.result.content.flatMap((item) =>
      item.type === "text" && item.text?.trim() ? [item.text] : [],
    )
    if (results.length) return results.join("\n\n")
  }
  return undefined
})
