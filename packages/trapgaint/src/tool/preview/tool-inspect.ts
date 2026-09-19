import { Effect, Schema } from "effect"
import * as Tool from "../tool"
import { PreviewDom } from "./dom"
import { PreviewShared } from "./shared"
import type { ConsoleEntry, Request } from "./page"
import SCREENSHOT from "./preview-screenshot.txt"
import SNAPSHOT from "./preview-snapshot.txt"
import INSPECT from "./preview-inspect.txt"
import CONSOLE from "./preview-console-logs.txt"
import LOGS from "./preview-logs.txt"
import NETWORK from "./preview-network.txt"

/**
 * The read-only preview tools. None of them asks for permission: they report what
 * a page the session already opened currently looks like, which is the same class
 * of act as `read` or `grep`.
 */

const serverId = Schema.optional(Schema.String).annotate({
  description: "Server ID from preview_start. Omit it when the session has exactly one preview.",
})

type Metadata = PreviewShared.Metadata

export const ScreenshotParameters = Schema.Struct({
  serverId,
  scale: Schema.optional(Schema.Number).annotate({
    description: "Shrink the image by this factor without changing the emulated viewport. Defaults to 1.",
  }),
})

export const SnapshotParameters = Schema.Struct({ serverId })

export const InspectParameters = Schema.Struct({
  serverId,
  selector: Schema.String.annotate({ description: "CSS selector, e.g. '.button' or '#header'." }),
  styles: Schema.optional(Schema.Array(Schema.String)).annotate({
    description: "CSS property names to return, hyphenated as in CSS. Omit for a general set.",
  }),
})

export const ConsoleParameters = Schema.Struct({
  serverId,
  level: Schema.optional(Schema.Literals(["all", "error", "warn"])).annotate({
    description: "Narrow to errors, or to warnings and above. Defaults to all.",
  }),
  lines: Schema.optional(Schema.Number).annotate({ description: "How many of the most recent entries. Defaults to 100." }),
})

export const LogsParameters = Schema.Struct({
  serverId,
  level: Schema.optional(Schema.Literals(["all", "error"])).annotate({
    description: "Narrow to stderr and lines that read like errors. Defaults to all.",
  }),
  lines: Schema.optional(Schema.Number).annotate({ description: "How many of the most recent lines. Defaults to 200." }),
  search: Schema.optional(Schema.String).annotate({ description: "Only lines containing this string." }),
})

export const NetworkParameters = Schema.Struct({
  serverId,
  filter: Schema.optional(Schema.Literals(["all", "failed"])).annotate({
    description: "Narrow to requests that failed or returned 400 and above. Defaults to all.",
  }),
  requestId: Schema.optional(Schema.String).annotate({
    description: "Return this request's full response body instead of the listing.",
  }),
})

export const PreviewScreenshotTool = Tool.define<typeof ScreenshotParameters, Metadata, never>(
  "preview_screenshot",
  Effect.succeed({
    description: SCREENSHOT,
    parameters: ScreenshotParameters,
    execute: (params: Schema.Schema.Type<typeof ScreenshotParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        const scale = params.scale && params.scale > 0 ? Math.min(params.scale, 1) : 1
        const data = yield* Effect.tryPromise(() => preview.page.screenshot(scale)).pipe(Effect.orDie)
        const viewport = preview.page.viewport
        return {
          title: `${preview.name} — screenshot`,
          metadata: {
            ...PreviewShared.common(preview),
            // Set so the wrapper leaves the result alone: a base64 image must not
            // be handed to the text truncator.
            truncated: false,
            viewport: viewport ? `${viewport.width}x${viewport.height}` : "host",
          },
          output: `Screenshot of ${preview.origin}${viewport ? ` at ${viewport.width}x${viewport.height}` : ""}.`,
          attachments: [{ type: "file" as const, mime: "image/jpeg", url: `data:image/jpeg;base64,${data}` }],
        }
      }),
  }),
)

export const PreviewSnapshotTool = Tool.define<typeof SnapshotParameters, Metadata, never>(
  "preview_snapshot",
  Effect.succeed({
    description: SNAPSHOT,
    parameters: SnapshotParameters,
    execute: (params: Schema.Schema.Type<typeof SnapshotParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        const tree = yield* Effect.tryPromise(() => PreviewDom.snapshot(preview.page)).pipe(Effect.orDie)
        const url = yield* Effect.tryPromise(() => preview.page.url()).pipe(Effect.orElseSucceed(() => preview.origin))
        return {
          title: `${preview.name} — snapshot`,
          metadata: { ...PreviewShared.common(preview), url },
          output: `${url}\n\n${tree}`,
        }
      }),
  }),
)

export const PreviewInspectTool = Tool.define<typeof InspectParameters, Metadata, never>(
  "preview_inspect",
  Effect.succeed({
    description: INSPECT,
    parameters: InspectParameters,
    execute: (params: Schema.Schema.Type<typeof InspectParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        const found = yield* Effect.tryPromise(() => PreviewDom.inspect(preview.page, params.selector, params.styles)).pipe(
          Effect.mapError((error) => (error as { error?: Error }).error ?? error),
          Effect.orDie,
        )
        const lines = [
          `${params.selector} → <${found.tagName}>${found.id ? ` #${found.id}` : ""}`,
          found.className ? `class: ${found.className}` : undefined,
          `box: ${round(found.box.width)}x${round(found.box.height)} at (${round(found.box.x)}, ${round(found.box.y)})`,
          found.count > 1 ? `note: ${found.count} elements match this selector; this is the first` : undefined,
          found.text ? `text: ${found.text}` : undefined,
          "",
          ...Object.entries(found.styles).map(([name, value]) => `${name}: ${value}`),
        ].filter((line) => line !== undefined)
        return {
          title: params.selector,
          metadata: { ...PreviewShared.common(preview), selector: params.selector, matches: found.count },
          output: lines.join("\n"),
        }
      }),
  }),
)

export const PreviewConsoleLogsTool = Tool.define<typeof ConsoleParameters, Metadata, never>(
  "preview_console_logs",
  Effect.succeed({
    description: CONSOLE,
    parameters: ConsoleParameters,
    execute: (params: Schema.Schema.Type<typeof ConsoleParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        const entries = preview.page.logs({ level: params.level, limit: params.lines })
        const errors = entries.filter((entry) => entry.level === "error").length
        const scoped = params.level && params.level !== "all" ? ` at level "${params.level}"` : ""
        return {
          title: `${preview.name} — console`,
          metadata: { ...PreviewShared.common(preview), entries: entries.length, errors },
          output:
            entries.length === 0
              ? `The page has printed nothing${scoped} since it opened. That is a real result, not a failure to read: a silent console means no errors were logged.`
              : entries.map(consoleLine).join("\n"),
        }
      }),
  }),
)

export const PreviewLogsTool = Tool.define<typeof LogsParameters, Metadata, never>(
  "preview_logs",
  Effect.succeed({
    description: LOGS,
    parameters: LogsParameters,
    execute: (params: Schema.Schema.Type<typeof LogsParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        const server = preview.server
        if (!server) {
          return {
            title: `${preview.name} — server logs`,
            metadata: { ...PreviewShared.common(preview), attached: true },
            output: [
              `This preview is attached to a server this session did not start, so there is no stdout or stderr to read —`,
              `whatever is serving ${preview.origin} owns its own output.`,
              "",
              "Use preview_console_logs for what the page itself reported.",
            ].join(" "),
          }
        }
        const result = server.logs.read({
          limit: params.lines,
          errorsOnly: params.level === "error",
          search: params.search,
        })
        const notes = [
          server.state.done
            ? `The dev server has exited (${server.state.signal ? `signal ${server.state.signal}` : `code ${server.state.exit ?? "unknown"}`}), so this is its final output.`
            : undefined,
          result.dropped > 0 ? `${result.dropped} earlier lines have already scrolled out of the buffer.` : undefined,
        ].filter((note) => note !== undefined)
        const body =
          result.lines.length === 0
            ? `No matching output.${params.search ? ` Nothing contains "${params.search}".` : params.level === "error" ? " Nothing on stderr and nothing that reads like an error." : " The server has printed nothing yet."}`
            : result.lines.map((entry) => (entry.stream === "stderr" ? `[stderr] ${entry.text}` : entry.text)).join("\n")
        return {
          title: `${preview.name} — server logs`,
          metadata: {
            ...PreviewShared.common(preview),
            lines: result.lines.length,
            dropped: result.dropped,
            running: !server.state.done,
          },
          output: notes.length > 0 ? `${notes.join(" ")}\n\n${body}` : body,
        }
      }),
  }),
)

export const PreviewNetworkTool = Tool.define<typeof NetworkParameters, Metadata, never>(
  "preview_network",
  Effect.succeed({
    description: NETWORK,
    parameters: NetworkParameters,
    execute: (params: Schema.Schema.Type<typeof NetworkParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        const requestID = params.requestId
        if (requestID) {
          const body = yield* Effect.tryPromise(() => preview.page.responseBody(requestID)).pipe(
            Effect.mapError((error) => (error as { error?: Error }).error ?? error),
            Effect.orDie,
          )
          return {
            title: `${preview.name} — ${requestID}`,
            metadata: { ...PreviewShared.common(preview), requestId: requestID, bytes: body.length },
            output:
              body === ""
                ? "The response body is empty. A 204, a redirect, or a request the browser served from cache all look like this."
                : body,
          }
        }
        const requests = preview.page.network({ failedOnly: params.filter === "failed" })
        const failed = requests.filter((entry) => entry.failure !== undefined || (entry.status ?? 0) >= 400).length
        return {
          title: `${preview.name} — ${requests.length === 1 ? "1 request" : `${requests.length} requests`}`,
          metadata: { ...PreviewShared.common(preview), requests: requests.length, failed },
          output:
            requests.length === 0
              ? params.filter === "failed"
                ? "Every recorded request succeeded."
                : "No requests have been recorded. The page may have loaded before this preview attached; reload it to capture them."
              : requests.map(requestLine).join("\n"),
        }
      }),
  }),
)

function consoleLine(entry: ConsoleEntry) {
  const where = entry.url ? ` (${entry.url}${entry.line !== undefined ? `:${entry.line + 1}` : ""})` : ""
  return `[${entry.level}] ${entry.text}${where}`
}

function requestLine(entry: Request) {
  const outcome = entry.failure ? `FAILED ${entry.failure}` : (entry.status?.toString() ?? "pending")
  return `${entry.method} ${outcome} ${entry.url}  requestId=${entry.id}`
}

function round(value: number) {
  return Math.round(value * 100) / 100
}
