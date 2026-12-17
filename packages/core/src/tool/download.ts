export * as DownloadTool from "./download"

import { ToolFailure } from "@trapgaint-ai/llm"
import { Effect, Layer, Schema } from "effect"
import { HttpClient } from "effect/unstable/http"
import { download, verifyDownload } from "../download"
import { downloadPathError } from "../download-path"
import { makeLocationNode } from "../effect/app-node"
import { LayerNodePlatform } from "../effect/app-node-platform"
import { FileMutation } from "../file-mutation"
import { FSUtil } from "../fs-util"
import { LocationMutation } from "../location-mutation"
import { PermissionV2 } from "../permission"
import { ToolRegistry } from "./registry"
import { Tool } from "./tool"
import { Tools } from "./tools"

export const name = "download"
export const Input = Schema.Struct({
  url: Schema.String.annotate({ description: "Direct HTTP or HTTPS URL of the requested file" }),
  filePath: Schema.String.annotate({ description: "New file path, relative to the active directory or absolute" }),
})

const Output = Schema.Struct({ filePath: Schema.String, bytes: Schema.Number, mime: Schema.String })

function failure(error: unknown, filePath: string) {
  if (error instanceof FileMutation.TargetExistsError) return `File already exists at ${filePath}. Choose a new path.`
  if (error instanceof PermissionV2.BlockedError) return "Download blocked by permission rules"
  if (error instanceof PermissionV2.CorrectedError) return `Download declined. User feedback: ${error.feedback}`
  if (error instanceof LocationMutation.PathError)
    return "Choose a valid file path within the workspace or an explicit absolute path."
  if (error instanceof Error && error.constructor === Error) return error.message
  return `Unable to download to ${filePath}`
}

const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tools = yield* Tools.Service
    const http = yield* HttpClient.HttpClient
    const mutation = yield* LocationMutation.Service
    const files = yield* FileMutation.Service
    const fs = yield* FSUtil.Service
    const permission = yield* PermissionV2.Service

    yield* tools
      .register({
        [name]: Tool.make({
          description:
            "Save a requested file directly from the web, preserving its bytes. Use a direct file URL. Existing files are never overwritten. Returns the saved path, size and content type.",
          input: Input,
          output: Output,
          toModelOutput: ({ output }) => [
            { type: "text", text: `Saved ${output.filePath} (${output.bytes} bytes, ${output.mime})` },
          ],
          execute: (input, context) =>
            Effect.gen(function* () {
              const invalid = downloadPathError(input.filePath)
              if (invalid) return yield* Effect.fail(new Error(invalid))
              const source = {
                sessionID: context.sessionID,
                agent: context.agent,
                source: { type: "tool" as const, messageID: context.assistantMessageID, callID: context.toolCallID },
              }
              const target = yield* mutation.resolve({ path: input.filePath, kind: "file" })
              if (target.externalDirectory) {
                yield* permission.assert({
                  ...source,
                  ...LocationMutation.externalDirectoryPermission(target.externalDirectory),
                })
              }
              yield* permission.assert({
                ...source,
                action: name,
                resources: [target.resource],
                save: [target.resource],
              })
              yield* permission.assert({
                ...source,
                action: "edit",
                resources: [target.resource],
                save: [target.resource],
              })
              if (yield* fs.exists(target.canonical))
                return yield* new FileMutation.TargetExistsError({ path: target.canonical })
              const result = yield* download(input.url, (url) =>
                permission.assert({ ...source, action: "webfetch", resources: [url], save: [url] }),
              ).pipe(Effect.provideService(HttpClient.HttpClient, http))
              yield* verifyDownload(target.canonical, result.bytes, result.mime)
              // A directory or symlink may have changed while waiting for permission or the transfer.
              const current = yield* mutation.resolve({ path: input.filePath, kind: "file" })
              if (current.canonical !== target.canonical)
                return yield* Effect.fail(new Error("Download destination changed"))
              yield* files.create({ target, content: result.bytes })
              const saved = yield* fs.stat(target.canonical)
              if (saved.type !== "File" || Number(saved.size) !== result.bytes.byteLength) {
                return yield* Effect.fail(new Error("Could not verify the saved file"))
              }
              return { filePath: target.canonical, bytes: result.bytes.byteLength, mime: result.mime }
            }).pipe(Effect.mapError((error) => new ToolFailure({ message: failure(error, input.filePath) }))),
        }),
      })
      .pipe(Effect.orDie)
  }),
)

export const node = makeLocationNode({
  name: "tool/download",
  layer,
  deps: [
    ToolRegistry.node,
    LocationMutation.node,
    FileMutation.node,
    FSUtil.node,
    PermissionV2.node,
    LayerNodePlatform.httpClient,
  ],
})
