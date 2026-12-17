import path from "node:path"
import { Effect, Schema } from "effect"
import { HttpClient } from "effect/unstable/http"
import { download, verifyDownload } from "@trapgaint-ai/core/download"
import { canExportDownload, downloadPathError, saveDownload } from "@trapgaint-ai/core/download-path"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { LocationMutation } from "@trapgaint-ai/core/location-mutation"
import { FileSystem } from "@trapgaint-ai/core/filesystem"
import { Watcher } from "@trapgaint-ai/core/filesystem/watcher"
import { InstanceState } from "@/effect/instance-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { EventV2Bridge } from "@/event-v2-bridge"
import { assertExternalDirectoryEffect } from "./external-directory"
import { Tool } from "./tool"

const Parameters = Schema.Struct({
  url: Schema.String.annotate({ description: "Direct HTTP or HTTPS URL of the requested file" }),
  filePath: Schema.String.annotate({ description: "New destination file, relative to the workspace or absolute" }),
})

export const DownloadTool = Tool.define(
  "download",
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient
    const fs = yield* FSUtil.Service
    const events = yield* EventV2Bridge.Service
    const flags = yield* RuntimeFlags.Service
    return {
      description:
        "Save a requested web file (including PDFs) to a new path. Prefer this to shell downloads. Retries interrupted transfers, validates file length and checks PDF boundaries. Maximum 32 MiB. Never overwrites an existing file. Returns the saved path, byte count and media type.",
      parameters: Parameters,
      execute: (input: typeof Parameters.Type, ctx: Tool.Context) =>
        Effect.gen(function* () {
          if (ctx.agent === "plan") throw new Error("Downloads require Agent mode.")
          const invalid = downloadPathError(input.filePath)
          if (invalid) throw new Error(invalid)
          const instance = yield* InstanceState.context
          const mutation = yield* LocationMutation.resolver(fs, instance.directory)
          const resolve = mutation.resolve({ path: input.filePath, kind: "file" })
          const target = yield* resolve
          const filepath = target.canonical
          yield* assertExternalDirectoryEffect(ctx, filepath)
          const resource = path.relative(instance.worktree, filepath)
          for (const permission of ["download", "edit"]) {
            yield* ctx.ask({ permission, patterns: [resource], always: [resource], metadata: { filepath } })
          }
          if (yield* fs.exists(filepath)) throw new Error("Destination already exists. Choose a new file path.")
          const result = yield* download(input.url, (url) =>
            ctx.ask({ permission: "webfetch", patterns: [url], always: [url], metadata: { url, filepath } }),
          ).pipe(Effect.provideService(HttpClient.HttpClient, http))
          yield* verifyDownload(filepath, result.bytes, result.mime)
          if ((yield* resolve).canonical !== filepath) throw new Error("Download destination changed")
          yield* saveDownload(fs, filepath, result.bytes)
          yield* events.publish(FileSystem.Event.Edited, { file: filepath })
          yield* events.publish(Watcher.Event.Updated, { file: filepath, event: "add" })
          const bytes = result.bytes.byteLength
          const mobile = flags.client === "mobile" && canExportDownload(filepath, process.env.TRAPGAINT_STATE_HOME)
          return {
            title: resource,
            output:
              `Saved ${filepath} (${bytes} bytes, ${result.mime})` +
              (mobile ? "\nTap Save on the download to choose a location on your Android device." : ""),
            metadata: { action: "download", filepath, bytes, mime: result.mime },
          }
        }).pipe(Effect.scoped, Effect.orDie),
    }
  }),
)
