import path from "path"
import { Effect, Schema } from "effect"
import { Shell } from "@trapgaint-ai/core/shell"
import { InstanceState } from "@/effect/instance-state"
import { ShellID } from "../shell/id"
import * as Tool from "../tool"
import { PreviewLaunch } from "./launch-config"
import { PreviewServer } from "./dev-server"
import { PreviewState } from "./state"
import { PreviewShared } from "./shared"
import START from "./preview-start.txt"
import STOP from "./preview-stop.txt"
import LIST from "./preview-list.txt"

const READY_TIMEOUT_MS = 60_000

export const StartParameters = Schema.Struct({
  name: Schema.String.annotate({
    description: "Configuration name from launch.json.",
  }),
})

export const StopParameters = Schema.Struct({
  serverId: Schema.String.annotate({ description: "Server ID from preview_start." }),
})

export const ListParameters = Schema.Struct({})

type Metadata = PreviewShared.Metadata

/**
 * `preview_start` asks under `bash`.
 *
 * It spawns a process from a file in the repo, so a ruleset that denies
 * `bun run dev` has to deny it here too — the same rule `unified-exec.ts`
 * follows. The whole command is matched as one pattern, so a compound dev script
 * is judged whole rather than reparsed into pieces.
 */
const command = (configuration: PreviewLaunch.Configuration) =>
  [configuration.runtimeExecutable ?? "", ...(configuration.runtimeArgs ?? [])].join(" ").trim()

/* The backend rejects with an Error whose message is the real reason (a debugger that
   would not attach, a window that closed); anything else stringifies. */
const describeCause = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export const PreviewStartTool = Tool.define<typeof StartParameters, Metadata, never>(
  "preview_start",
  Effect.succeed({
    description: START,
    parameters: StartParameters,
    execute: (params: Schema.Schema.Type<typeof StartParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const instance = yield* InstanceState.context
        const existing = PreviewState.byName(ctx.sessionID, params.name)
        if (existing) {
          return {
            title: params.name,
            metadata: { ...PreviewShared.common(existing), reused: true },
            output: `Preview ${existing.id} for "${params.name}" is already running at ${existing.origin}.`,
          }
        }

        const loaded = yield* PreviewLaunch.load(instance.directory).pipe(
          Effect.mapError((error) => error as Error),
          Effect.orDie,
        )
        if (!loaded) {
          throw new Error(
            `No launch.json in this project. Create ${path.join(".trapgaint", "launch.json")} with the write tool:\n\n${PreviewLaunch.EXAMPLE}`,
          )
        }
        const configuration = PreviewLaunch.select(loaded, params.name)
        const origin = PreviewLaunch.origin(configuration)
        const attach = PreviewLaunch.attachOnly(configuration)

        if (PreviewState.atCapacity(ctx.sessionID)) {
          throw new Error(
            `Already holding the maximum of ${PreviewState.capacity} previews. Stop one first.\n\n${PreviewState.listing(ctx.sessionID)}`,
          )
        }

        const cwd = configuration.cwd
          ? path.isAbsolute(configuration.cwd)
            ? configuration.cwd
            : path.join(instance.directory, configuration.cwd)
          : instance.directory

        let server: PreviewServer.Started | undefined
        if (!attach) {
          const line = command(configuration)
          if (!line) {
            throw new Error(
              `Configuration "${params.name}" has no runtimeExecutable, so there is nothing to start. Give it one, or add a "url" to attach to a server you are already running.`,
            )
          }
          yield* ctx.ask({
            permission: ShellID.ToolID,
            patterns: [line],
            always: [line],
            metadata: { command: line, cwd, preview: params.name },
          })
          server = PreviewServer.start({
            executable: configuration.runtimeExecutable!,
            args: configuration.runtimeArgs ?? [],
            cwd,
            env: { ...process.env, ...(configuration.env ?? {}) },
          })
        }

        const ready = yield* Effect.promise(() =>
          PreviewServer.waitUntilReady({
            origin,
            timeoutMs: READY_TIMEOUT_MS,
            abort: ctx.abort,
            alive: () => (server ? !server.state.done : true),
          }),
        )
        if (!ready.ready) {
          const logs = server?.logs.read({ limit: 40 })
          if (server && !server.state.done) yield* Effect.sync(() => Shell.killTree(server!.child, { exited: () => server!.state.done }))
          const tail = logs?.lines.length ? `\n\nLast output:\n${logs.lines.map((line) => line.text).join("\n")}` : ""
          throw new Error(`The preview never came up: ${ready.reason}.${tail}`)
        }

        const backend = PreviewState.currentBackend()
        // On the desktop the preview belongs in a window the user can watch, which
        // the main process installs as the backend before the server accepts calls
        // (see remote-backend.ts / preview-host.ts). If it is still the default
        // headless chromium here, that window plumbing never ran: fail with a clear
        // reason instead of silently launching a headless browser off disk that the
        // user cannot see — and that the packaged app does not even ship.
        if (process.env.TRAPGAINT_CLIENT === "desktop" && backend.kind === "chromium") {
          if (server && !server.state.done) {
            yield* Effect.sync(() => Shell.killTree(server!.child, { exited: () => server!.state.done }))
          }
          throw new Error(
            "The desktop preview window did not initialize, so there is nowhere to open the page. This is a bug in the app's preview host, not your project. Restart the app and try again; if it persists, the preview backend failed to install at startup.",
          )
        }
        // Catch explicitly and rethrow with the underlying reason. The masking form
        // (mapError + orDie) collapsed a failed open into Effect's generic
        // "An error occurred in Effect.tryPromise", so a debugger that could not attach
        // or a window that never came up gave the user nothing to act on.
        const opened = yield* Effect.tryPromise({
          try: () => backend.open({ origin }),
          catch: (cause) => new Error(`Could not open the desktop preview: ${describeCause(cause)}`),
        }).pipe(
          Effect.tapError(() =>
            server && !server.state.done
              ? Effect.sync(() => Shell.killTree(server!.child, { exited: () => server!.state.done }))
              : Effect.void,
          ),
          Effect.orDie,
        )
        yield* Effect.tryPromise({
          try: () => opened.page.navigate(origin),
          catch: (cause) => new Error(`The desktop preview opened but would not load ${origin}: ${describeCause(cause)}`),
        }).pipe(
          Effect.tapError(() => Effect.promise(() => opened.dispose())),
          Effect.orDie,
        )

        const preview = PreviewState.add({
          owner: ctx.sessionID,
          name: params.name,
          origin,
          cwd,
          server,
          page: opened.page,
          dispose: async () => {
            await opened.dispose().catch(() => {})
            if (server && !server.state.done) {
              await Shell.killTree(server.child, { exited: () => server.state.done }).catch(() => {})
            }
          },
        })

        yield* ctx.metadata({ title: `${params.name} — ${origin}` })
        return {
          title: `${params.name} — ${origin}`,
          metadata: { ...PreviewShared.common(preview), backend: backend.kind, attached: attach },
          output: [
            `Preview ${preview.id} is serving ${params.name} at ${origin}${attach ? " (attached to a server this session did not start)" : ""}.`,
            "",
            "Pass its serverId to the other preview tools. Check preview_console_logs and preview_logs for errors before trusting what you see.",
          ].join("\n"),
        }
      }),
  }),
)

export const PreviewStopTool = Tool.define<typeof StopParameters, Metadata, never>(
  "preview_stop",
  Effect.succeed({
    description: STOP,
    parameters: StopParameters,
    execute: (params: Schema.Schema.Type<typeof StopParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const preview = yield* PreviewShared.resolve(ctx, params.serverId)
        yield* ctx.ask({
          permission: "preview_stop",
          patterns: [preview.name],
          always: ["*"],
          metadata: { serverId: preview.id, name: preview.name },
        })
        const attached = preview.server === undefined
        yield* Effect.promise(() => PreviewState.remove(preview))
        return {
          title: preview.name,
          metadata: { serverId: preview.id, origin: preview.origin, previews: PreviewState.owned(ctx.sessionID).length },
          output: attached
            ? `Closed the page for ${preview.id}. The server at ${preview.origin} is still running — this session did not start it.`
            : `Stopped ${preview.id} and its dev server at ${preview.origin}.`,
        }
      }),
  }),
)

export const PreviewListTool = Tool.define<typeof ListParameters, Metadata, never>(
  "preview_list",
  Effect.succeed({
    description: LIST,
    parameters: ListParameters,
    execute: (_params: Schema.Schema.Type<typeof ListParameters>, ctx: Tool.Context<Metadata>) =>
      Effect.gen(function* () {
        const mine = PreviewState.owned(ctx.sessionID)
        return {
          title: mine.length === 1 ? "1 preview" : `${mine.length} previews`,
          metadata: { previews: mine.length },
          output: PreviewState.listing(ctx.sessionID),
        }
      }),
  }),
)
