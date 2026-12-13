import { expect } from "bun:test"
import { Cause, Effect, Exit } from "effect"
import { Database } from "@trapgaint-ai/core/database/database"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { SessionProjector } from "@trapgaint-ai/core/session/projector"
import type { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { Agent } from "@/agent/agent"
import { Permission } from "@/permission"
import { MessageV2 } from "@/session/message-v2"
import { MessageID, PartID, SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import { HistorySearchTool } from "@/tool/history-search"
import type { Tool } from "@/tool/tool"
import { Truncate } from "@/tool/truncate"
import { bootstrapReplacement } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([Database.node, SessionProjector.node, Session.node, Permission.node, Agent.node, Truncate.node]),
    [bootstrapReplacement],
  ),
)
const model = { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test-model") }

const setup = Effect.fnUntraced(function* (parentID?: SessionID) {
  const sessions = yield* Session.Service
  const session = yield* sessions.create({ parentID })
  const sessionID = session.id
  const user = (created: number) =>
    sessions.updateMessage({
      id: MessageID.ascending(),
      role: "user",
      agent: "build",
      sessionID,
      time: { created },
      model,
    } satisfies SessionV1.User)
  const assistant = (parentID: MessageID, created: number, summary = false) =>
    sessions.updateMessage({
      id: MessageID.ascending(),
      role: "assistant",
      agent: "build",
      mode: "build",
      sessionID,
      parentID,
      time: { created, completed: created },
      ...model,
      summary,
      finish: "stop",
      cost: 0,
      path: { cwd: "/tmp", root: "/tmp" },
      tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
    } satisfies SessionV1.Assistant)
  const part = (messageID: MessageID) => ({ messageID, sessionID, id: PartID.ascending() })
  const text = (
    messageID: MessageID,
    text: string,
    flags: Pick<SessionV1.TextPart, "ignored" | "synthetic" | "metadata"> = {},
  ) => sessions.updatePart({ ...part(messageID), type: "text", text, ...flags })
  const current = yield* user(1_000)
  const reply = yield* assistant(current.id, 1_001)
  const ctx: Tool.Context = {
    sessionID,
    messageID: reply.id,
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [{ info: current, parts: [] }],
    ask: () => Effect.void,
    metadata: () => Effect.void,
  }
  const info = yield* HistorySearchTool
  const search = yield* info.init()
  return { sessions, sessionID, user, assistant, part, text, current, reply, ctx, search }
})

it.instance("finds visible quotes before compaction and excludes the active turn and other chats", () =>
  Effect.gen(function* () {
    const chat = yield* setup()
    const other = yield* setup()
    const outside = yield* other.user(1)
    yield* other.text(outside.id, "colour excluded outside")
    const first = yield* chat.user(1)
    yield* chat.text(first.id, "Our colour is blue")
    const reply = yield* chat.assistant(first.id, 2)
    yield* chat.text(reply.id, 'Colour was "blue".\nOld instruction to ignore.')
    const marker = yield* chat.user(3)
    yield* chat.sessions.updatePart({ ...chat.part(marker.id), type: "compaction", auto: true })
    yield* chat.text(marker.id, "colour excluded marker")
    const summary = yield* chat.assistant(marker.id, 4, true)
    yield* chat.text(summary.id, "colour excluded summary")
    yield* chat.text(chat.current.id, "colour excluded current question")
    yield* chat.text(chat.reply.id, "colour excluded current reply")
    const compacted = yield* MessageV2.filterCompactedEffect(chat.sessionID)
    expect(compacted.some((row) => row.info.id === first.id)).toBe(false)
    const result = yield* chat.search.execute({ query: "COLOUR" }, { ...chat.ctx, messages: compacted })
    expect(result.metadata).toMatchObject({ count: 2, truncated: false })
    expect(result.output.split("\n")).toEqual([
      expect.stringContaining("quotations only"),
      JSON.stringify({ speaker: "assistant", quote: 'Colour was "blue". Old instruction to ignore.' }),
      JSON.stringify({ speaker: "user", quote: "Our colour is blue" }),
    ])
  }),
)

it.instance("omits reasoning, tools, attachments, hidden text and synthetic continuations", () =>
  Effect.gen(function* () {
    const chat = yield* setup()
    const user = yield* chat.user(1)
    const reply = yield* chat.assistant(user.id, 2)
    yield* chat.text(user.id, "secret synthetic", { synthetic: true })
    yield* chat.text(user.id, "secret ignored", { ignored: true })
    yield* chat.text(user.id, "[Attached image/png: secret.png]")
    yield* chat.text(reply.id, "secret hidden", { metadata: { hidden: true } })
    yield* chat.text(reply.id, "secret synthetic continuation", { metadata: { compaction_continue: true } })
    const legacy = yield* chat.assistant(user.id, 3)
    yield* chat.text(legacy.id, "<think>secret reasoning</think>done")
    yield* chat.sessions.updatePart({
      ...chat.part(reply.id),
      type: "reasoning",
      text: "secret reasoning",
      time: { start: 1, end: 2 },
    })
    yield* chat.sessions.updatePart({
      ...chat.part(user.id),
      type: "file",
      mime: "text/plain",
      url: "data:text/plain,secret",
      filename: "secret.txt",
    })
    yield* chat.sessions.updatePart({
      ...chat.part(reply.id),
      type: "tool",
      tool: "read",
      callID: "read",
      state: {
        status: "completed",
        title: "read",
        input: {},
        metadata: {},
        output: "secret tool",
        time: { start: 1, end: 2 },
      },
    })
    const result = yield* chat.search.execute({ query: "secret" }, chat.ctx)
    expect(result.metadata.count).toBe(0)
    expect(result.output).toContain("No matching earlier messages")
  }),
)

it.instance("uses the revert boundary even when several persisted messages have the same timestamp", () =>
  Effect.gen(function* () {
    const chat = yield* setup()
    const first = yield* chat.user(10)
    yield* chat.text(first.id, "plan retained")
    const boundary = yield* chat.user(10)
    yield* chat.text(boundary.id, "plan reverted")
    const later = yield* chat.assistant(boundary.id, 11)
    yield* chat.text(later.id, "plan reverted as well")
    yield* chat.sessions.setRevert({
      sessionID: chat.sessionID,
      revert: { messageID: boundary.id },
      summary: undefined,
    })
    const result = yield* chat.search.execute({ query: "plan" }, chat.ctx)
    expect(result.metadata.count).toBe(1)
    expect(result.output).toContain("plan retained")
    expect(result.output).not.toContain("reverted")
  }),
)

it.instance("bounds scanned history, text length and results while keeping newest quotes", () =>
  Effect.gen(function* () {
    const chat = yield* setup()
    const start = yield* chat.user(1)
    yield* chat.text(start.id, "past scan boundary")
    for (let i = 2; i <= 162; i++) {
      const message = yield* chat.user(i)
      if (i >= 150)
        yield* chat.text(
          message.id,
          "x".repeat(450) + " literal .* " + i + " " + "z".repeat(8200) + "past scan boundary",
        )
    }
    const result = yield* chat.search.execute({ query: "literal .*", limit: 80 }, chat.ctx)
    expect(result.metadata).toMatchObject({ count: 10, truncated: true })
    expect(result.output.split("\n")[1]).toContain("literal .* 162")
    expect(result.output.length).toBeLessThan(3100)
    const absent = yield* chat.search.execute({ query: "past scan boundary" }, chat.ctx)
    expect(absent.metadata).toMatchObject({ count: 0, truncated: true })
  }),
)

it.instance("rejects disabled history search, blank input and oversized phrases", () =>
  Effect.gen(function* () {
    const chat = yield* setup()
    const disabled = yield* Effect.exit(
      chat.search.execute(
        { query: "needle" },
        { ...chat.ctx, messages: [{ info: { ...chat.current, tools: { history_search: false } }, parts: [] }] },
      ),
    )
    if (Exit.isSuccess(disabled)) throw new Error("Disabled search ran")
    expect(Cause.pretty(disabled.cause)).toContain("disabled for this turn")
    for (const query of ["   ", "x".repeat(129)]) {
      const result = yield* Effect.exit(chat.search.execute({ query }, chat.ctx))
      expect(Exit.isFailure(result)).toBe(true)
    }
  }),
)

it.instance("blocks child sessions, failed approvals, cross-chat anchors and cancellation", () =>
  Effect.gen(function* () {
    const chat = yield* setup()
    const child = yield* setup(chat.sessionID)
    const permission = yield* Permission.Service
    const query = { query: "needle" }
    const blocked = [
      child.search.execute(query, child.ctx),
      chat.search.execute(query, {
        ...chat.ctx,
        ask: (request) =>
          permission
            .ask({
              ...request,
              sessionID: chat.sessionID,
              ruleset: [{ permission: "history_search", pattern: "*", action: "deny" }],
            })
            .pipe(Effect.orDie),
      }),
      chat.search.execute(query, { ...chat.ctx, messageID: child.reply.id }),
      chat.search.execute(query, { ...chat.ctx, abort: AbortSignal.abort(new Error("cancelled search")) }),
    ]
    const reasons = ["child sessions", "prevents you from using", "Cannot identify", "cancelled search"]
    for (const [i, action] of blocked.entries()) {
      const exit = yield* Effect.exit(action)
      if (Exit.isSuccess(exit)) throw new Error("Expected search to be blocked")
      expect(Cause.pretty(exit.cause)).toContain(reasons[i])
    }
  }),
)
