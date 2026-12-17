import { convert, fetchContent } from "@trapgaint-ai/core/tool/webfetch"
import { Effect, Schema } from "effect"
import { HttpClient } from "effect/unstable/http"
import { Tool } from "./tool"
import DESCRIPTION from "./webfetch.txt"

export const Parameters = Schema.Struct({
  url: Schema.String.annotate({ description: "The URL to fetch content from" }),
  format: Schema.Literals(["text", "markdown", "html"])
    .annotate({
      description: "The format to return the content in (text, markdown, or html). Defaults to markdown.",
      default: "markdown",
    })
    .pipe(Schema.withDecodingDefault(Effect.succeed("markdown" as const))),
  timeout: Schema.optional(Schema.Number).annotate({ description: "Optional timeout in seconds (max 120)" }),
})

export const WebFetchTool = Tool.define(
  "webfetch",
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context) =>
        Effect.gen(function* () {
          if (!params.url.startsWith("http://") && !params.url.startsWith("https://")) {
            throw new Error("URL must start with http:// or https://")
          }

          yield* ctx.ask({
            permission: "webfetch",
            patterns: [params.url],
            always: ["*"],
            metadata: {
              url: params.url,
              format: params.format,
              timeout: params.timeout,
            },
          })

          const response = yield* fetchContent(http, params, { images: true })
          const title = `${params.url} (${response.contentType})`
          if (response.image) {
            return {
              title,
              output: "Image fetched successfully",
              metadata: {},
              attachments: [
                {
                  type: "file" as const,
                  mime: response.mime,
                  url: `data:${response.mime};base64,${response.body.toString("base64")}`,
                },
              ],
            }
          }
          return {
            title,
            output: convert(new TextDecoder().decode(response.body), response.contentType, params.format),
            metadata: {},
          }
        }).pipe(Effect.orDie),
    }
  }),
)
