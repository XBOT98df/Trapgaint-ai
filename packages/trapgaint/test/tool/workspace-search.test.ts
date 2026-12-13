import path from "node:path"
import { expect } from "bun:test"
import { Cause, Effect, Exit } from "effect"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { Ripgrep } from "@trapgaint-ai/core/ripgrep"
import { Agent } from "@/agent/agent"
import { Git } from "@/git"
import { Permission } from "@/permission"
import { MessageID, SessionID } from "@/session/schema"
import type { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { WorkspaceSearchTool } from "@/tool/workspace-search"
import { TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      CrossSpawnSpawner.node,
      FSUtil.node,
      Ripgrep.node,
      Truncate.node,
      Agent.node,
      Git.node,
      Permission.node,
    ]),
  ),
)
const ctx: Tool.Context = {
  sessionID: SessionID.make("ses_test"),
  messageID: MessageID.make("msg_test"),
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
}

const setup = Effect.fnUntraced(function* (files: Record<string, string>) {
  const test = yield* TestInstance
  yield* Effect.forEach(Object.entries(files), ([file, content]) =>
    Effect.promise(() => Bun.write(path.join(test.directory, file), content)),
  )
  const info = yield* WorkspaceSearchTool
  return yield* info.init()
})

it.instance("ranks declarations and paths above partial references and shows one real line per file", () =>
  Effect.gen(function* () {
    const search = yield* setup({
      "src/session/reset_password.ts": "// reset password\nexport function resetPassword() {}\nresetPassword()",
      "src/helpers.py": "def reset_password(): pass",
      "src/log.ts": "console.log('password')",
      "docs/password-reset.md": "Instructions",
    })
    const result = yield* search.execute({ query: "Where is the password reset implemented?" }, ctx)
    expect(result.output.split("\n")).toEqual([
      "src/session/reset_password.ts:2: export function resetPassword() {}",
      "src/helpers.py:1: def reset_password(): pass",
      "docs/password-reset.md",
      "src/log.ts:1: console.log('password')",
    ])
    expect(result.metadata).toMatchObject({ count: 4, truncated: false })
    const single = yield* search.execute({ query: "resetPassword", limit: 1 }, ctx)
    expect(single.output).toStartWith("src/session/reset_password.ts:2:")
    expect(single.metadata).toMatchObject({ count: 1, truncated: true })
  }),
)

it.instance(
  "honors ignored and private paths, avoids large files and bounds long snippets",
  () =>
    Effect.gen(function* () {
      const search = yield* setup({
        ".gitignore": "ignored/\n",
        "ignored/session.ts": "session",
        ".env.local": "session",
        "node_modules/dep/session.ts": "session",
        "private.pem": "session",
        "app.env.dev": "session",
        "large.ts": "session".repeat(50000),
        "src/[id]/details.ts": "x".repeat(500) + " session " + "y".repeat(500),
      })
      const result = yield* search.execute({ query: "session" }, ctx)
      expect(result.metadata.count).toBe(1)
      expect(result.output).toStartWith("src/[id]/details.ts:1: …")
      expect(result.output).toContain(" session ")
      expect(result.output.length).toBeLessThan(330)
    }),
  { git: true },
)

it.instance("treats input as literal keywords and gives a clear empty result", () =>
  Effect.gen(function* () {
    const search = yield* setup({ "src/test.ts": "test line" })
    const result = yield* search.execute({ query: "(unrelated.*)+|[nothing]" }, ctx)
    expect(result.metadata.count).toBe(0)
    expect(result.output).toContain("No matches found")
    const empty = yield* search.execute({ query: "...???" }, ctx)
    expect(empty.output).toContain("specific search term")
  }),
)

it.instance("prioritizes path matches before applying the file budget and caps returned files", () =>
  Effect.gen(function* () {
    const search = yield* setup({
      ...Object.fromEntries(Array.from({ length: 330 }, (_, i) => ["a/notes-" + i + ".txt", "debounce"])),
      "z/debounce-handler.ts": "export function debounceHandler() {}",
    })
    const result = yield* search.execute({ query: "debounce handler", limit: 500 }, ctx)
    expect(result.output).toStartWith("z/debounce-handler.ts:1: export function debounceHandler() {}")
    expect(result.metadata).toMatchObject({ count: 20, truncated: true })
    expect(result.output).toContain("Search limited")
  }),
)

it.instance("requires workspace, glob and grep approvals before returning paths or snippets", () =>
  Effect.gen(function* () {
    const search = yield* setup({ "reset.ts": "reset()" })
    const permissions = yield* Permission.Service
    for (const [permission, pattern] of [
      ["workspace_search", "*"],
      ["glob", "*"],
      ["grep", "*"],
      ["grep", "reset"],
      ["grep", "resetPassword"],
    ]) {
      const result = yield* Effect.exit(
        search.execute(
          { query: "resetPassword" },
          {
            ...ctx,
            ask: (request) =>
              permissions
                .ask({
                  ...request,
                  sessionID: ctx.sessionID,
                  ruleset: [
                    { permission: "*", pattern: "*", action: "allow" },
                    { permission, pattern, action: "deny" },
                  ],
                })
                .pipe(Effect.orDie),
          },
        ),
      )
      if (Exit.isSuccess(result)) throw new Error("Unexpected permission bypass for " + permission)
      expect(Cause.pretty(result.cause)).toContain("prevents you from using")
    }
  }),
)

it.instance("honors the newest user message disabling a prerequisite after compaction", () =>
  Effect.gen(function* () {
    const search = yield* setup({ "needle.ts": "needle" })
    for (const tool of ["glob", "grep"]) {
      const messages: Tool.Context["messages"] = [2, 1].map((created) => ({
        info: {
          id: MessageID.ascending(),
          sessionID: ctx.sessionID,
          role: "user",
          time: { created },
          agent: ctx.agent,
          tools: { [tool]: created === 1 },
          model: { providerID: ProviderV2.ID.trapgaint, modelID: ModelV2.ID.make("test") },
        },
        parts: [],
      }))
      const exit = yield* Effect.exit(search.execute({ query: "needle" }, { ...ctx, messages }))
      if (Exit.isSuccess(exit)) throw new Error("Unexpected bypass for disabled " + tool)
      expect(Cause.pretty(exit.cause)).toContain("requires enabled glob and grep")
    }
  }),
)

it.instance("stops before scanning when cancelled during permission checks", () =>
  Effect.gen(function* () {
    const search = yield* setup({ "needle.ts": "needle" })
    const controller = new AbortController()
    const exit = yield* Effect.exit(
      search.execute(
        { query: "needle" },
        {
          ...ctx,
          abort: controller.signal,
          ask: () =>
            Effect.sync(() => controller.abort(new Error("cancelled search"))).pipe(Effect.andThen(Effect.never)),
        },
      ),
    )
    if (Exit.isSuccess(exit)) throw new Error("Cancelled search returned results")
    expect(Cause.pretty(exit.cause)).toContain("cancelled search")
  }),
)
