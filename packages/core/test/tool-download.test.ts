import { describe, expect } from "bun:test"
import path from "node:path"
import { Effect, Fiber, Layer } from "effect"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { Location } from "@trapgaint-ai/core/location"
import { PermissionV2 } from "@trapgaint-ai/core/permission"
import { AbsolutePath } from "@trapgaint-ai/core/schema"
import { SessionV2 } from "@trapgaint-ai/core/session"
import { DownloadTool } from "@trapgaint-ai/core/tool/download"
import { ToolRegistry } from "@trapgaint-ai/core/tool/registry"
import { ToolOutputStore } from "@trapgaint-ai/core/tool-output-store"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"
import { it } from "./lib/effect"
import { toolIdentity, settleTool, toolDefinitions } from "./lib/tool"

const bytes = new Uint8Array([0, 255, 128, 5, 10])
const setup = Effect.fnUntraced(function* (deny?: string) {
  const tmp = yield* Effect.acquireRelease(
    Effect.promise(() => tmpdir()),
    (dir) => Effect.promise(() => dir[Symbol.asyncDispose]()),
  )
  const assertions: PermissionV2.AssertInput[] = []
  const requests: string[] = []
  const started = Promise.withResolvers<void>()
  const resume = Promise.withResolvers<void>()
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
          const url = new URL(request.url)
          requests.push(url.pathname)
          if (url.pathname === "/redirect") return Response.redirect(new URL("/file", url).href, 302)
          if (url.pathname === "/delayed") {
            started.resolve()
            await resume.promise
          }
          if (url.pathname === "/page")
            return new Response("<html>Landing page</html>", { headers: { "content-type": "text/html" } })
          return new Response(bytes, { headers: { "content-type": "application/octet-stream" } })
        },
      }),
    ),
    (server) =>
      Effect.promise(() => {
        resume.resolve()
        return server.stop(true)
      }),
  )
  const permission = Layer.succeed(
    PermissionV2.Service,
    PermissionV2.Service.of({
      assert: (input) =>
        Effect.gen(function* () {
          assertions.push(input)
          if (input.action === deny) return yield* new PermissionV2.BlockedError({ rules: [] })
        }),
      ask: () => Effect.die("unused"),
      reply: () => Effect.die("unused"),
      get: () => Effect.die("unused"),
      forSession: () => Effect.die("unused"),
      list: () => Effect.die("unused"),
    }),
  )
  const layer = AppNodeBuilder.build(LayerNode.group([ToolRegistry.node, ToolRegistry.toolsNode, DownloadTool.node]), [
    [
      Location.node,
      Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(tmp.path) }))),
    ],
    [PermissionV2.node, permission],
    [ToolOutputStore.node, ToolOutputStore.nodeWithoutConfig],
  ])
  const context = yield* Layer.build(layer)
  const registry = yield* ToolRegistry.Service.pipe(Effect.provide(context))
  const call = (filePath: string, route = "/file") =>
    settleTool(registry, {
      ...toolIdentity,
      sessionID: SessionV2.ID.make("ses_download"),
      call: {
        type: "tool-call",
        name: "download",
        id: "call-download",
        input: { url: new URL(route, server.url).href, filePath },
      },
    })
  return {
    registry,
    url: server.url,
    directory: tmp.path,
    assertions,
    requests,
    call,
    started: Effect.promise(() => started.promise),
    resume: resume.resolve,
  }
})

describe("DownloadTool", () => {
  it.live("checks each URL and saves the original bytes to a new file", () =>
    Effect.gen(function* () {
      const tool = yield* setup()
      const file = Bun.file(path.join(tool.directory, "assets/example.bin"))
      const result = yield* tool.call("assets/example.bin", "/redirect")
      expect(result.result.type).toBe("text")
      expect(result.output?.structured).toEqual({
        filePath: file.name,
        bytes: bytes.length,
        mime: "application/octet-stream",
      })
      expect(yield* Effect.promise(() => file.bytes())).toEqual(bytes)
      expect(tool.requests).toEqual(["/redirect", "/file"])
      expect(tool.assertions).toMatchObject([
        { action: "download", resources: ["assets/example.bin"] },
        { action: "edit", resources: ["assets/example.bin"] },
        { action: "webfetch", resources: [new URL("/redirect", tool.url).href] },
        { action: "webfetch", resources: [new URL("/file", tool.url).href] },
      ])
    }),
  )

  it.live("omits the tool when downloads are denied", () =>
    Effect.gen(function* () {
      const tool = yield* setup()
      expect(yield* toolDefinitions(tool.registry, [{ action: "download", resource: "*", effect: "deny" }])).toEqual([])
    }),
  )

  for (const action of ["download", "edit", "webfetch", "external_directory"]) {
    it.live(`honors ${action} denial before network or file changes`, () =>
      Effect.gen(function* () {
        const tool = yield* setup(action)
        const target =
          action === "external_directory"
            ? path.join(tool.directory, "..", path.basename(tool.directory) + ".bin")
            : path.join(tool.directory, "data.bin")
        expect((yield* tool.call(target)).result.type).toBe("error")
        expect(tool.assertions.at(-1)?.action).toBe(action)
        expect(tool.requests).toEqual([])
        expect(yield* Effect.promise(() => Bun.file(target).exists())).toBe(false)
      }),
    )
  }

  it.live("rejects a landing page in place of a PDF", () =>
    Effect.gen(function* () {
      const tool = yield* setup()
      expect((yield* tool.call("report.pdf", "/page")).result.type).toBe("error")
      expect(yield* Effect.promise(() => Bun.file(path.join(tool.directory, "report.pdf")).exists())).toBe(false)
    }),
  )

  it.live("preserves existing files and rejects relative escapes before fetching", () =>
    Effect.gen(function* () {
      const tool = yield* setup()
      const file = Bun.file(path.join(tool.directory, "data.bin"))
      yield* Effect.promise(() => Bun.write(file, "keep"))
      expect((yield* tool.call("data.bin")).result.type).toBe("error")
      expect((yield* tool.call("../escape.bin")).result.type).toBe("error")
      expect(yield* Effect.promise(() => file.text())).toBe("keep")
      expect(tool.requests).toEqual([])
    }),
  )

  it.live("preserves a file created while the transfer is in flight", () =>
    Effect.gen(function* () {
      const tool = yield* setup()
      const file = Bun.file(path.join(tool.directory, "race.bin"))
      const transfer = yield* tool.call("race.bin", "/delayed").pipe(Effect.forkChild)
      yield* tool.started
      yield* Effect.promise(() => Bun.write(file, "keep"))
      tool.resume()
      expect((yield* Fiber.join(transfer)).result.type).toBe("error")
      expect(yield* Effect.promise(() => file.text())).toBe("keep")
    }),
  )

  it.live("leaves no output when interrupted during the transfer", () =>
    Effect.gen(function* () {
      const tool = yield* setup()
      const transfer = yield* tool.call("cancel.bin", "/delayed").pipe(Effect.forkChild)
      yield* tool.started
      yield* Fiber.interrupt(transfer)
      tool.resume()
      expect(yield* Effect.promise(() => Bun.file(path.join(tool.directory, "cancel.bin")).exists())).toBe(false)
    }),
  )
})
