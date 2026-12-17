import { afterEach, expect } from "bun:test"
import { createServer, type Server } from "node:http"
import { streamText } from "ai"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { Effect } from "effect"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { disposeAllInstances, provideTmpdirInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { Env } from "@/env"
import { Plugin } from "@/plugin"
import { Provider } from "@/provider/provider"

afterEach(async () => {
  await disposeAllInstances()
})

const it = testEffect(
  LayerNode.compile(LayerNode.group([Provider.node, Env.node, Plugin.node, CrossSpawnSpawner.node])),
)

function responsesProviderConfig(url: string) {
  return {
    formatter: false,
    lsp: false,
    provider: {
      omniai: {
        name: "OmniAI",
        npm: "@ai-sdk/openai",
        api: url,
        options: { apiKey: "test-key", baseURL: url },
        models: {
          "gpt-6.3-astra": {
            name: "GPT-6.3 Astra",
            tool_call: true,
            reasoning: true,
          },
        },
      },
    },
  }
}

async function responsesServer(chunks: string[]): Promise<{ server: Server; url: string }> {
  const server = createServer((_, res) => {
    res.writeHead(200, { "content-type": "text/event-stream" })
    res.flushHeaders()
    void (async () => {
      for (const chunk of chunks) {
        res.write(chunk)
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      res.end()
    })()
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("server did not bind to a TCP port")
  return { server, url: `http://127.0.0.1:${address.port}/v1` }
}

it.live("normalizes sub2api placeholder frames and missing response.id on @ai-sdk/openai streams", () =>
  Effect.gen(function* () {
    const raw = [
      'event: response.created\ndata: {"response":{"created_at":1797334703,"error":null,"model":"gpt-6.3-astra","object":"response","output":[],"status":"in_progress","usage":null},"sequence_number":0,"type":"response.created"}\n\n',
      'event: response.in_progress\ndata: {"response":{"created_at":1797334703,"error":null,"model":"gpt-6.3-astra","object":"response","output":[],"status":"in_progress","usage":null},"sequence_number":1,"type":"response.in_progress"}\n\n',
      'event: response.output_item.added\ndata: {"item":{"content":[],"id":"msg_subfirst_1","role":"assistant","status":"in_progress","type":"message"},"output_index":0,"sequence_number":2,"sub2api_placeholder":true,"type":"response.output_item.added"}\n\n',
      'event: response.content_part.added\ndata: {"content_index":0,"item_id":"msg_subfirst_1","output_index":0,"part":{"annotations":[],"logprobs":[],"text":"","type":"output_text"},"sequence_number":3,"sub2api_placeholder":true,"type":"response.content_part.added"}\n\n',
      'event: response.output_text.delta\ndata: {"content_index":0,"delta":" ","item_id":"msg_subfirst_1","logprobs":[],"output_index":0,"sequence_number":4,"sub2api_placeholder":true,"type":"response.output_text.delta"}\n\n',
      'event: response.output_text.done\ndata: {"content_index":0,"item_id":"msg_subfirst_1","logprobs":[],"output_index":0,"sequence_number":5,"sub2api_placeholder":true,"text":" "}\n\n',
      'event: response.content_part.done\ndata: {"content_index":0,"item_id":"msg_subfirst_1","output_index":0,"part":{"annotations":[],"logprobs":[],"text":" ","type":"output_text"},"sequence_number":6,"sub2api_placeholder":true,"type":"response.content_part.done"}\n\n',
      'event: response.output_item.done\ndata: {"item":{"content":[{"annotations":[],"logprobs":[],"text":" ","type":"output_text"}],"id":"msg_subfirst_1","role":"assistant","status":"completed","type":"message"},"output_index":0,"sequence_number":7,"sub2api_placeholder":true,"type":"response.output_item.done"}\n\n',
      'event: response.output_item.added\ndata: {"type":"response.output_item.added","sequence_number":8,"output_index":1,"item":{"type":"message","id":"msg_real_1","role":"assistant","status":"in_progress","content":[],"phase":"final_answer"}}\n\n',
      'event: response.content_part.added\ndata: {"type":"response.content_part.added","sequence_number":9,"item_id":"msg_real_1","output_index":1,"content_index":0,"part":{"type":"output_text","text":"","annotations":[],"logprobs":[]}}\n\n',
      'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","sequence_number":10,"item_id":"msg_real_1","output_index":1,"content_index":0,"delta":"OK","logprobs":[]}\n\n',
      'event: response.output_text.done\ndata: {"type":"response.output_text.done","sequence_number":11,"item_id":"msg_real_1","output_index":1,"content_index":0,"text":"OK","logprobs":[]}\n\n',
      'event: response.content_part.done\ndata: {"type":"response.content_part.done","sequence_number":12,"item_id":"msg_real_1","output_index":1,"content_index":0,"part":{"type":"output_text","text":"OK","annotations":[],"logprobs":[]}}\n\n',
      'event: response.output_item.done\ndata: {"type":"response.output_item.done","sequence_number":13,"output_index":1,"item":{"type":"message","id":"msg_real_1","role":"assistant","status":"completed","content":[{"type":"output_text","text":"OK","annotations":[],"logprobs":[]}]}}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","sequence_number":14,"response":{"id":"resp_real_1","object":"response","created_at":1797334703,"status":"completed","model":"gpt-6.3-astra","output":[],"usage":{"input_tokens":10,"output_tokens":1,"total_tokens":11}}}\n\n',
    ].join("")

    // Split across an arbitrary boundary inside a JSON frame to verify buffering.
    const split = 120
    const server = yield* Effect.acquireRelease(
      Effect.promise(() => responsesServer([raw.slice(0, split), raw.slice(split)])),
      (server) => Effect.sync(() => server.server.close()),
    )

    yield* provideTmpdirInstance(
      () =>
        Effect.gen(function* () {
          const provider = yield* Provider.Service
          const model = yield* provider.getModel(ProviderV2.ID.make("omniai"), ModelV2.ID.make("gpt-6.3-astra"))
          const result = streamText({
            model: yield* provider.getLanguage(model),
            messages: [{ role: "user", content: "Reply with OK" }],
          })

          const events = yield* Effect.promise(async () => {
            const errors: unknown[] = []
            let text = ""
            let finishReason: string | undefined
            for await (const part of result.fullStream) {
              if (part.type === "error") errors.push(part.error)
              if (part.type === "text-delta") text += part.text
              if (part.type === "finish") finishReason = part.finishReason
            }
            return { errors, text, finishReason }
          })

          expect(events.errors).toEqual([])
          expect(events.text).toBe("OK")
          expect(events.finishReason).toBe("stop")
        }),
      { config: responsesProviderConfig(server.url) },
    )
  }),
)
