import { ConfigV1 } from "@trapgaint-ai/core/v1/config/config"
import { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { Database } from "@trapgaint-ai/core/database/database"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { SessionProjector } from "@trapgaint-ai/core/session/projector"
import { eq } from "drizzle-orm"
import { EventV2Bridge } from "@/event-v2-bridge"
import { expect } from "bun:test"
import { Cause, Deferred, Duration, Effect, Exit, Fiber, Layer, Stream } from "effect"
import path from "path"
import { fileURLToPath } from "url"
import { NamedError } from "@trapgaint-ai/core/util/error"
import { Agent as AgentSvc } from "../../src/agent/agent"
import { BackgroundJob } from "@/background/job"
import { Command } from "../../src/command"
import { Config } from "@/config/config"
import { LSP } from "@/lsp/lsp"
import { MCP } from "../../src/mcp"
import { Permission } from "../../src/permission"
import { Plugin } from "../../src/plugin"
import { Provider as ProviderSvc } from "@/provider/provider"
import { Env } from "../../src/env"
import { Git } from "../../src/git"
import { Image } from "../../src/image/image"

import { Question } from "../../src/question"
import { Todo } from "../../src/session/todo"
import { Session } from "@/session/session"
import { SessionMessageTable } from "@trapgaint-ai/core/session/sql"
import { LLM } from "../../src/session/llm"
import { MessageV2 } from "../../src/session/message-v2"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { SessionCompaction } from "../../src/session/compaction"
import { SessionSummary } from "../../src/session/summary"
import { Instruction } from "../../src/session/instruction"
import { SessionProcessor } from "../../src/session/processor"
import { SessionPrompt } from "../../src/session/prompt"
import { SessionRevert } from "../../src/session/revert"
import { SessionRunState } from "../../src/session/run-state"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { SessionStatus } from "../../src/session/status"
import { SessionV2 } from "@trapgaint-ai/core/session"
import { SessionExecution } from "@trapgaint-ai/core/session/execution"
import { Skill } from "../../src/skill"
import { SystemPrompt } from "../../src/session/system"
import { Shell } from "@trapgaint-ai/core/shell"
import { Snapshot } from "../../src/snapshot"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { Ripgrep } from "@trapgaint-ai/core/ripgrep"
import { Format } from "../../src/format"
import { bootstrapReplacement, TestInstance } from "../fixture/fixture"
import { awaitWithTimeout, pollWithTimeout, testEffect } from "../lib/effect"
import { raw, reply, TestLLMServer } from "../lib/llm-server"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { ModelV2 } from "@trapgaint-ai/core/model"
import { LocationServiceMap, locationServiceMapLayer } from "@trapgaint-ai/core/location-services"
import { LLMEvent } from "@trapgaint-ai/llm"

const summary = Layer.succeed(
  SessionSummary.Service,
  SessionSummary.Service.of({
    summarize: () => Effect.void,
    diff: () => Effect.succeed([]),
    computeDiff: () => Effect.succeed([]),
  }),
)

const ref = {
  providerID: ProviderV2.ID.make("test"),
  modelID: ModelV2.ID.make("test-model"),
}

function withSh<A, E, R>(fx: () => Effect.Effect<A, E, R>) {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      const prev = process.env.SHELL
      process.env.SHELL = "/bin/sh"
      Shell.preferred.reset()
      return prev
    }),
    () => fx(),
    (prev) =>
      Effect.sync(() => {
        if (prev === undefined) delete process.env.SHELL
        else process.env.SHELL = prev
        Shell.preferred.reset()
      }),
  )
}

function toolPart(parts: SessionV1.Part[]) {
  return parts.find((part): part is SessionV1.ToolPart => part.type === "tool")
}

type CompletedToolPart = SessionV1.ToolPart & { state: SessionV1.ToolStateCompleted }
type ErrorToolPart = SessionV1.ToolPart & { state: SessionV1.ToolStateError }

function completedTool(parts: SessionV1.Part[]) {
  const part = toolPart(parts)
  expect(part?.state.status).toBe("completed")
  return part?.state.status === "completed" ? (part as CompletedToolPart) : undefined
}

function errorTool(parts: SessionV1.Part[]) {
  const part = toolPart(parts)
  expect(part?.state.status).toBe("error")
  return part?.state.status === "error" ? (part as ErrorToolPart) : undefined
}

function makeMcp(instructions: MCP.ServerInstructions[] = []) {
  return Layer.succeed(
    MCP.Service,
    MCP.Service.of({
      status: () => Effect.succeed({}),
      clients: () => Effect.succeed({}),
      instructions: () => Effect.succeed(instructions),
      tools: () => Effect.succeed({}),
      prompts: () => Effect.succeed({}),
      resources: () => Effect.succeed({}),
      resourceTemplates: () => Effect.succeed({}),
      add: () => Effect.succeed({ status: { status: "disabled" as const } }),
      connect: () => Effect.void,
      disconnect: () => Effect.void,
      getPrompt: () => Effect.succeed(undefined),
      readResource: () => Effect.succeed(undefined),
      startAuth: () => Effect.die("unexpected MCP auth in prompt-effect tests"),
      authenticate: () => Effect.die("unexpected MCP auth in prompt-effect tests"),
      finishAuth: () => Effect.die("unexpected MCP auth in prompt-effect tests"),
      removeAuth: () => Effect.void,
      supportsOAuth: () => Effect.succeed(false),
      hasStoredTokens: () => Effect.succeed(false),
      getAuthStatus: () => Effect.succeed("not_authenticated" as const),
    }),
  )
}

const lsp = Layer.succeed(
  LSP.Service,
  LSP.Service.of({
    init: () => Effect.void,
    status: () => Effect.succeed([]),
    hasClients: () => Effect.succeed(false),
    touchFile: () => Effect.void,
    diagnostics: () => Effect.succeed({}),
    hover: () => Effect.succeed(undefined),
    definition: () => Effect.succeed([]),
    references: () => Effect.succeed([]),
    implementation: () => Effect.succeed([]),
    documentSymbol: () => Effect.succeed([]),
    workspaceSymbol: () => Effect.succeed([]),
    prepareCallHierarchy: () => Effect.succeed([]),
    incomingCalls: () => Effect.succeed([]),
    outgoingCalls: () => Effect.succeed([]),
  }),
)

const processorCreateStarted: Array<() => void> = []
const blockingProcessor = Layer.succeed(
  SessionProcessor.Service,
  SessionProcessor.Service.of({
    create: () => Effect.sync(() => processorCreateStarted.shift()?.()).pipe(Effect.andThen(Effect.never)),
  }),
)

const runtimeFlags = RuntimeFlags.layer({ experimentalEventSystem: true })

const testLLMServerNode = LayerNode.make({ service: TestLLMServer, layer: TestLLMServer.layer, deps: [] })

const promptRoot = LayerNode.group([
  SessionPrompt.node,
  Session.node,
  SessionProjector.node,
  MessageV2.node,
  Snapshot.node,
  LLM.node,
  Env.node,
  AgentSvc.node,
  Command.node,
  Permission.node,
  Plugin.node,
  Config.node,
  ProviderSvc.node,
  LSP.node,
  MCP.node,
  FSUtil.node,
  BackgroundJob.node,
  SessionStatus.node,
  SessionRunState.node,
  Database.node,
  EventV2Bridge.node,
  Question.node,
  Todo.node,
  ToolRegistry.node,
  Skill.node,
  Git.node,
  Ripgrep.node,
  Format.node,
  Truncate.node,
  SessionProcessor.node,
  Image.node,
  SessionCompaction.node,
  SessionRevert.node,
  Instruction.node,
  SystemPrompt.node,
  CrossSpawnSpawner.node,
  RuntimeFlags.node,
])

function makePrompt(input?: { mcpInstructions?: MCP.ServerInstructions[]; processor?: "blocking" }) {
  const replacements = [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp(input?.mcpInstructions)],
    [RuntimeFlags.node, runtimeFlags],
    bootstrapReplacement,
  ] as const
  if (input?.processor === "blocking") {
    return LayerNode.compile(promptRoot, [...replacements, [SessionProcessor.node, blockingProcessor]])
  }
  return LayerNode.compile(promptRoot, replacements)
}

function makeHttp(input?: {
  mcpInstructions?: MCP.ServerInstructions[]
  processor?: "blocking"
  flags?: typeof runtimeFlags
}) {
  const root = LayerNode.group([promptRoot, testLLMServerNode])
  const replacements = [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp(input?.mcpInstructions)],
    [RuntimeFlags.node, input?.flags ?? runtimeFlags],
    bootstrapReplacement,
  ] as const
  if (input?.processor === "blocking") {
    return LayerNode.compile(root, [...replacements, [SessionProcessor.node, blockingProcessor]])
  }
  return LayerNode.compile(root, replacements)
}

function makeHttpNoLLMServer(input?: { mcpInstructions?: MCP.ServerInstructions[]; processor?: "blocking" }) {
  return makePrompt(input)
}

const it = testEffect(makeHttp())
const mobile = testEffect(makeHttp({ flags: RuntimeFlags.layer({ experimentalEventSystem: true, client: "mobile" }) }))
const desktop = testEffect(
  makeHttp({ flags: RuntimeFlags.layer({ experimentalEventSystem: true, client: "desktop" }) }),
)
const noLLMServer = testEffect(makeHttpNoLLMServer())
const raceNoLLMServer = testEffect(makeHttpNoLLMServer({ processor: "blocking" }))

// A provider that answers with nothing at all: a step that opens, closes and
// finishes without text, reasoning or a tool call. That is the shape the user
// sees as "the response just stopped" -- it turns up most often on the step
// right after a tool call failed -- so the loop has to retry it instead of
// accepting silence as the answer.
const emptyTurn = () => [
  LLMEvent.stepStart({ index: 0 }),
  LLMEvent.stepFinish({ index: 0, reason: "stop" }),
  LLMEvent.finish({ reason: "stop" }),
]
const spokenTurn = (text: string) => [
  LLMEvent.stepStart({ index: 0 }),
  LLMEvent.textStart({ id: "text-1" }),
  LLMEvent.textDelta({ id: "text-1", text }),
  LLMEvent.textEnd({ id: "text-1" }),
  LLMEvent.stepFinish({ index: 0, reason: "stop" }),
  LLMEvent.finish({ reason: "stop" }),
]
const hostedSearch = (name: string) => [
  LLMEvent.toolCall({ id: "search-1", name, input: { query: "release notes" }, providerExecuted: true }),
  LLMEvent.toolResult({
    id: "search-1",
    name,
    result: { type: "text", value: "https://example.test/release-notes" },
    providerExecuted: true,
  }),
]
const readTurn = (...paths: string[]) => [
  LLMEvent.stepStart({ index: 0 }),
  ...paths.map((filePath, index) => LLMEvent.toolCall({ id: "read-" + index, name: "read", input: { filePath } })),
  ...paths.map((filePath, index) =>
    filePath === "present.txt"
      ? LLMEvent.toolResult({ id: "read-" + index, name: "read", result: { type: "text", value: "found it" } })
      : LLMEvent.toolError({ id: "read-" + index, name: "read", message: "File missing" }),
  ),
  LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
  LLMEvent.finish({ reason: "tool-calls" }),
]
const EDIT_MISSING_NEW_STRING_WARNING = '⚠ Could not execute tool(s): "edit": required field "newString" is missing'

// Scripted, network-free stand-in for the provider: each loop step shifts the
// next turn off the queue so a test can say "empty, then an answer". Requests
// are recorded so a test can assert on the system prompt and history the loop
// actually sent, without an HTTP mock the sandbox will not let us bind.
const scripted = {
  turns: [] as Array<Array<LLMEvent>>,
  calls: 0,
  inputs: [] as Array<{
    system: string[]
    messages: ReadonlyArray<{ role: string; content: unknown }>
    tools: string[]
  }>,
}
const scriptedLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: (input) =>
      Stream.suspend(() => {
        scripted.calls++
        scripted.inputs.push({ system: input.system, messages: input.messages, tools: Object.keys(input.tools) })
        return Stream.fromIterable(scripted.turns.shift() ?? emptyTurn())
      }),
  }),
)
const script = (...turns: Array<Array<LLMEvent>>) =>
  Effect.sync(() => {
    scripted.turns = turns
    scripted.calls = 0
    scripted.inputs = []
  })
const scriptedIt = testEffect(
  LayerNode.compile(promptRoot, [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, makeMcp()],
    [RuntimeFlags.node, runtimeFlags],
    [LLM.node, scriptedLLM],
    bootstrapReplacement,
  ]),
)
const withMcpInstructions = testEffect(
  makeHttp({
    mcpInstructions: [
      {
        name: "guide-server",
        instructions: "Use lookup before mutate.",
        tools: ["guide-server_lookup"],
      },
    ],
  }),
)
const unix = process.platform !== "win32" ? it.instance : it.instance.skip
const unixNoLLMServer = process.platform !== "win32" ? noLLMServer.instance : noLLMServer.instance.skip

// Config that registers a custom "test" provider with a "test-model" model
// so provider model lookup succeeds inside the loop.
const cfg = {
  provider: {
    test: {
      name: "Test",
      id: "test",
      env: [],
      npm: "@ai-sdk/openai-compatible",
      models: {
        "test-model": {
          id: "test-model",
          name: "Test Model",
          attachment: false,
          reasoning: false,
          temperature: false,
          tool_call: true,
          release_date: "2025-01-01",
          limit: { context: 100000, output: 10000 },
          cost: { input: 0, output: 0 },
          options: {},
        },
      },
      options: {
        apiKey: "test-key",
        baseURL: "http://localhost:1/v1",
      },
    },
  },
}

function providerCfg(url: string) {
  return {
    ...cfg,
    provider: {
      ...cfg.provider,
      test: {
        ...cfg.provider.test,
        options: {
          ...cfg.provider.test.options,
          baseURL: url,
        },
      },
    },
  }
}

const writeText = Effect.fn("test.writeText")(function* (file: string, text: string) {
  const fs = yield* FSUtil.Service
  yield* fs.writeWithDirs(file, text)
})

const writeConfig = Effect.fn("test.writeConfig")(function* (dir: string, config: Partial<ConfigV1.Info>) {
  yield* writeText(
    path.join(dir, "trapgaint.json"),
    JSON.stringify({ $schema: "https://trapgaint.studio/config.json", ...config }),
  )
})

const useServerConfig = Effect.fn("test.useServerConfig")(function* (config: (url: string) => Partial<ConfigV1.Info>) {
  const { directory: dir } = yield* TestInstance
  const llm = yield* TestLLMServer
  yield* writeConfig(dir, config(llm.url))
  return { dir, llm }
})

// Wait for a session's runner to enter a busy state. SessionStatus is flipped
// inside Runner.startShell's serialized transition, so cancel can't no-op once
// we observe it.
const waitForBusy = (sessionID: SessionID, duration: Duration.Input = "2 seconds") =>
  pollWithTimeout(
    Effect.gen(function* () {
      const status = yield* SessionStatus.Service
      const s = yield* status.get(sessionID)
      return s.type === "busy" ? (true as const) : undefined
    }),
    `session ${sessionID} never became busy`,
    duration,
  )

const hasBash = Effect.sync(() => Bun.which("bash") !== null)

const deferredAsPromise = <A>(deferred: Deferred.Deferred<A>): PromiseLike<A> => ({
  then: (onfulfilled, onrejected) => {
    Effect.runFork(
      Deferred.await(deferred).pipe(
        Effect.match({
          onFailure: (error) => {
            onrejected?.(error)
          },
          onSuccess: (value) => {
            onfulfilled?.(value)
          },
        }),
      ),
    )
    return deferredAsPromise(deferred) as PromiseLike<never>
  },
})

function defer<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const succeedVoid = (deferred: Deferred.Deferred<void>) => {
  Effect.runSync(Deferred.succeed(deferred, void 0).pipe(Effect.ignore))
}

const user = Effect.fn("test.user")(function* (sessionID: SessionID, text: string) {
  const session = yield* Session.Service
  const msg = yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "user",
    sessionID,
    agent: "build",
    model: ref,
    time: { created: Date.now() },
  })
  yield* session.updatePart({
    id: PartID.ascending(),
    messageID: msg.id,
    sessionID,
    type: "text",
    text,
  })
  return msg
})

const seed = Effect.fn("test.seed")(function* (sessionID: SessionID, opts?: { finish?: string }) {
  const session = yield* Session.Service
  const msg = yield* user(sessionID, "hello")
  const assistant: SessionV1.Assistant = {
    id: MessageID.ascending(),
    role: "assistant",
    parentID: msg.id,
    sessionID,
    mode: "build",
    agent: "build",
    cost: 0,
    path: { cwd: "/tmp", root: "/tmp" },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: ref.modelID,
    providerID: ref.providerID,
    time: { created: Date.now() },
    ...(opts?.finish ? { finish: opts.finish } : {}),
  }
  yield* session.updateMessage(assistant)
  yield* session.updatePart({
    id: PartID.ascending(),
    messageID: assistant.id,
    sessionID,
    type: "text",
    text: "hi there",
  })
  return { user: msg, assistant }
})

const addSubtask = (sessionID: SessionID, messageID: MessageID, model = ref) =>
  Effect.gen(function* () {
    const session = yield* Session.Service
    yield* session.updatePart({
      id: PartID.ascending(),
      messageID,
      sessionID,
      type: "subtask",
      prompt: "look into the cache key path",
      description: "inspect bug",
      agent: "general",
      model,
    })
  })

const boot = Effect.fn("test.boot")(function* (input?: { title?: string }) {
  const config = yield* Config.Service
  const prompt = yield* SessionPrompt.Service
  const run = yield* SessionRunState.Service
  const sessions = yield* Session.Service
  yield* config.get()
  const chat = yield* sessions.create(input ?? { title: "Pinned" })
  return { prompt, run, sessions, chat }
})

// Loop semantics

noLLMServer.instance(
  "loop exits immediately when last assistant has stop finish",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* seed(chat.id, { finish: "stop" })

      const result = yield* prompt.loop({ sessionID: chat.id })
      expect(result.info.role).toBe("assistant")
      if (result.info.role === "assistant") expect(result.info.finish).toBe("stop")
    }),
  { config: cfg },
)

noLLMServer.instance(
  "loop exits for a completed parent turn with nonmonotonic message IDs",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      const userID = MessageID.make("msg_z_user")
      const assistantID = MessageID.make("msg_a_assistant")
      yield* sessions.updateMessage({
        id: userID,
        role: "user",
        sessionID: chat.id,
        agent: "build",
        model: ref,
        time: { created: 100 },
      })
      yield* sessions.updateMessage({
        id: assistantID,
        role: "assistant",
        parentID: userID,
        sessionID: chat.id,
        mode: "build",
        agent: "build",
        cost: 0,
        path: { cwd: "/tmp", root: "/tmp" },
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        modelID: ref.modelID,
        providerID: ref.providerID,
        time: { created: 200, completed: 201 },
        finish: "stop",
      })

      const result = yield* prompt.loop({ sessionID: chat.id })

      expect(result.info.id).toBe(assistantID)
    }),
  { config: cfg },
)

it.instance("loop exits without an LLM request for interrupted orphan tool calls", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const seeded = yield* seed(chat.id, { finish: "stop" })
    yield* sessions.updatePart({
      id: PartID.ascending(),
      messageID: seeded.assistant.id,
      sessionID: chat.id,
      type: "tool",
      callID: "interrupted-call",
      tool: "edit",
      state: {
        status: "error",
        input: {},
        error: "Tool execution aborted",
        metadata: { interrupted: true },
        time: { start: 1, end: 2 },
      },
    })

    const result = yield* prompt.loop({ sessionID: chat.id })
    expect(result.info.id).toBe(seeded.assistant.id)
    expect(yield* llm.hits).toHaveLength(0)
  }),
)

it.instance("loop calls LLM and returns assistant message", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    yield* llm.text("world")

    const result = yield* prompt.loop({ sessionID: chat.id })
    expect(result.info.role).toBe("assistant")
    const parts = result.parts.filter((p) => p.type === "text")
    expect(parts.some((p) => p.type === "text" && p.text === "world")).toBe(true)
    expect(yield* llm.hits).toHaveLength(1)
  }),
)

withMcpInstructions.instance(
  "loop includes MCP instructions in model system context",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.text("done")
      yield* user(chat.id, "hello")
      yield* prompt.loop({ sessionID: chat.id })

      const hits = yield* llm.hits
      const body = JSON.stringify(hits[0]?.body)
      expect(body).toContain('<server name=\\"guide-server\\">')
      expect(body).toContain("Use lookup before mutate.")
    }),
  15_000,
)

// A session with a parent is a subagent session, and its caller only ever reads
// its last message. The loop has to say so, or the subagent signs off to a user
// who is not there.
scriptedIt.instance(
  "tells a session with a parent that its final message is the deliverable",
  () =>
    Effect.gen(function* () {
      yield* script(spokenTurn("dug"))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const parent = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      const child = yield* sessions.create({
        parentID: parent.id,
        title: "digging (@build subagent)",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })

      yield* prompt.prompt({ sessionID: child.id, agent: "build", parts: [{ type: "text", text: "hello" }] })

      const system = scripted.inputs[0]?.system.join("\n\n") ?? ""
      expect(system).toContain("You are running as a subagent")
      expect(system).toContain("Your final message IS your return value")
    }),
  { config: cfg },
  30_000,
)

scriptedIt.instance(
  "leaves a top-level session out of the subagent instructions",
  () =>
    Effect.gen(function* () {
      yield* script(spokenTurn("answered"))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })

      yield* prompt.prompt({ sessionID: chat.id, agent: "build", parts: [{ type: "text", text: "hello" }] })

      const system = scripted.inputs[0]?.system.join("\n\n") ?? ""
      expect(system).not.toContain("You are running as a subagent")
    }),
  { config: cfg },
  30_000,
)

it.instance("legacy prompt emits message events without session.next events", () =>
  Effect.gen(function* () {
    const events = yield* EventV2Bridge.Service
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Pinned",
      agent: "plan",
      model: { providerID: ProviderV2.ID.make("old"), id: ModelV2.ID.make("old-model") },
    })
    const seen: string[] = []
    const off = yield* events.listen((event) => {
      seen.push(event.type)
      return Effect.void
    })

    const first = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      model: ref,
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    const second = yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "again" }],
    })
    yield* off

    expect(first.info.role).toBe("user")
    expect(second.info.role).toBe("user")
    if (first.info.role === "user" && second.info.role === "user") {
      expect(first.info.model).toEqual(ref)
      expect(second.info.model).toEqual(ref)
    }
    expect(yield* sessions.get(chat.id)).toMatchObject({
      agent: "build",
      model: { providerID: ref.providerID, id: ref.modelID },
    })
    expect(seen).toContain(Session.Event.Updated.type)
    expect(seen).toContain(MessageV2.Event.Updated.type)
    expect(seen).toContain(MessageV2.Event.PartUpdated.type)
    expect(seen.filter((type) => type.startsWith("session.next."))).toEqual([])
  }),
)

it.instance("loop surfaces content-filter finishes as session errors", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const events = yield* EventV2Bridge.Service
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    const errors: NonNullable<SessionV1.Assistant["error"]>[] = []
    const expected = {
      name: "ContentFilterError",
      data: { message: "The response was blocked by the provider's content filter" },
    } satisfies NonNullable<SessionV1.Assistant["error"]>
    const off = yield* events.listen((event) => {
      if (event.type !== Session.Event.Error.type) return Effect.void
      const data = event.data as typeof Session.Event.Error.data.Type
      if (data.sessionID === chat.id && data.error) errors.push(data.error)
      return Effect.void
    })

    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    yield* llm.push(reply().text("partial response").contentFilter())

    const result = yield* prompt.loop({ sessionID: chat.id })
    const stored = yield* MessageV2.get({ sessionID: chat.id, messageID: result.info.id })
    yield* off

    expect(yield* llm.hits).toHaveLength(1)
    expect(result.info.role).toBe("assistant")
    expect(stored.info.role).toBe("assistant")
    if (result.info.role === "assistant" && stored.info.role === "assistant") {
      expect(result.info.finish).toBe("content-filter")
      expect(result.info.error).toEqual(expected)
      expect(stored.info.error).toEqual(result.info.error)
      expect(errors).toContainEqual(expected)
    }
    expect(result.parts).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "text", text: "partial response" })]),
    )
  }),
)

it.instance("loop stops provider overflow instead of auto-compacting when disabled", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig((url) => ({
      ...providerCfg(url),
      compaction: { auto: false },
    }))
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })

    yield* llm.error(413, { error: { message: "request entity too large" } })
    yield* prompt.prompt({
      sessionID: chat.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })

    const result = yield* prompt.loop({ sessionID: chat.id })
    const messages = yield* sessions.messages({ sessionID: chat.id })

    expect(result.info.role).toBe("assistant")
    if (result.info.role === "assistant") {
      expect(result.info.error?.name).toBe("ContextOverflowError")
      expect(result.info.finish).toBe("error")
    }
    expect(messages.some((message) => message.parts.some((part) => part.type === "compaction"))).toBe(false)
  }),
)

noLLMServer.instance.skip(
  "prompt emits v2 prompted and synthetic events (v2 projector disabled)",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })

      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [
          { type: "text", text: "hello v2" },
          {
            type: "file",
            mime: "text/plain",
            filename: "note.txt",
            url: "data:text/plain;base64,bm90ZSBjb250ZW50",
          },
        ],
      })

      const messages = yield* SessionV2.Service.use((session) => session.messages({ sessionID: chat.id })).pipe(
        Effect.provide(
          LayerNode.compile(SessionV2.node, [
            [SessionExecution.node, SessionExecution.noopLayer],
            [LocationServiceMap.node, locationServiceMapLayer],
          ]),
        ),
      )
      const { db } = yield* Database.Service
      const row = yield* db
        .select()
        .from(SessionMessageTable)
        .where(eq(SessionMessageTable.session_id, chat.id))
        .get()
        .pipe(Effect.orDie)
      expect(messages.find((message) => message.type === "user")).toMatchObject({ type: "user", text: "hello v2" })
      expect(typeof row?.data.time.created).toBe("number")
      expect(messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: "synthetic", text: expect.stringContaining("Called the Read tool") }),
          expect.objectContaining({ type: "synthetic", text: "note content" }),
        ]),
      )
    }),
  { config: cfg },
)

it.instance("static loop returns assistant text through local provider", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Prompt provider",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })

    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })

    yield* llm.text("world")

    const result = yield* prompt.loop({ sessionID: session.id })
    expect(result.info.role).toBe("assistant")
    expect(result.parts.some((part) => part.type === "text" && part.text === "world")).toBe(true)
    expect(yield* llm.hits).toHaveLength(1)
    expect(yield* llm.pending).toBe(0)
  }),
)

it.instance("static loop consumes queued replies across turns", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Prompt provider turns",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })

    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello one" }],
    })

    yield* llm.text("world one")

    const first = yield* prompt.loop({ sessionID: session.id })
    expect(first.info.role).toBe("assistant")
    expect(first.parts.some((part) => part.type === "text" && part.text === "world one")).toBe(true)

    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello two" }],
    })

    yield* llm.text("world two")

    const second = yield* prompt.loop({ sessionID: session.id })
    expect(second.info.role).toBe("assistant")
    expect(second.parts.some((part) => part.type === "text" && part.text === "world two")).toBe(true)

    expect(yield* llm.hits).toHaveLength(2)
    expect(yield* llm.pending).toBe(0)
  }),
)

it.instance("loop continues when finish is tool-calls", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    yield* llm.tool("first", { value: "first" })
    yield* llm.text("second")

    const result = yield* prompt.loop({ sessionID: session.id })
    expect(yield* llm.calls).toBe(2)
    expect(result.info.role).toBe("assistant")
    if (result.info.role === "assistant") {
      expect(result.parts.some((part) => part.type === "text" && part.text === "second")).toBe(true)
      expect(result.info.finish).toBe("stop")
    }
  }),
)

scriptedIt.instance(
  "loop still stops after a single spoken turn",
  () =>
    Effect.gen(function* () {
      // The empty-turn retry must not make ordinary replies loop twice.
      yield* script(spokenTurn("done"))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({ title: "One turn" })

      const result = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "hello" }],
      })

      expect(scripted.calls).toBe(1)
      expect(result.parts.some((part) => part.type === "text" && part.text === "done")).toBe(true)
      const msgs = yield* sessions.messages({ sessionID: session.id })
      expect(msgs.filter((msg) => msg.info.role === "assistant")).toHaveLength(1)
    }),
  { config: cfg },
  30_000,
)

scriptedIt.instance(
  "loop retries an empty assistant turn instead of ending the response",
  () =>
    Effect.gen(function* () {
      // The provider says "stop" but sends nothing back. Accepting that leaves
      // the user staring at silence -- usually right after a tool call failed --
      // so the loop must ask again rather than treating it as a finished turn.
      yield* script(emptyTurn(), spokenTurn("recovered"))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({
        title: "Empty turn",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })

      const result = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "hello" }],
      })

      expect(scripted.calls).toBe(2)
      // The retry has to tell the model what went wrong, otherwise it has no
      // reason to answer differently the second time.
      const retry = scripted.inputs[1]?.messages.at(-1)
      expect(retry?.role).toBe("user")
      expect(String(retry?.content)).toContain("Your previous response was empty")
      expect(result.info.role).toBe("assistant")
      expect(result.parts.some((part) => part.type === "text" && part.text === "recovered")).toBe(true)
      if (result.info.role === "assistant") expect(result.info.error).toBeUndefined()
    }),
  { config: cfg },
  30_000,
)

scriptedIt.instance(
  "loop continues past reasoning and progress updates until there is a user-facing answer",
  () =>
    Effect.gen(function* () {
      yield* script(
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.reasoningStart({ id: "r" }),
          LLMEvent.reasoningDelta({ id: "r", text: "considering the result" }),
          LLMEvent.reasoningEnd({ id: "r" }),
          ...emptyTurn().slice(1),
        ],
        [
          ...spokenTurn("I will check.").slice(0, 3),
          LLMEvent.textEnd({ id: "text-1", providerMetadata: { openai: { phase: "commentary" } } }),
          ...emptyTurn().slice(1),
        ],
        spokenTurn("The result is 42."),
      )
      const current = yield* boot()
      yield* user(current.chat.id, "What is six times seven?")
      const result = yield* current.prompt.loop({ sessionID: current.chat.id })

      expect(scripted.calls).toBe(3)
      expect(result.parts).toContainEqual(expect.objectContaining({ type: "text", text: "The result is 42." }))
    }),
  { config: cfg },
)

scriptedIt.instance(
  "loop continues from a hosted web search and progress update to a local tool and answer",
  () =>
    Effect.gen(function* () {
      yield* script(
        [
          ...spokenTurn("I will check the release notes.").slice(0, 3),
          LLMEvent.textEnd({ id: "text-1", providerMetadata: { openai: { phase: "commentary" } } }),
          ...hostedSearch("web_search"),
          ...emptyTurn().slice(1),
        ],
        readTurn("present.txt"),
        spokenTurn("They match."),
      )
      const current = yield* boot()
      yield* user(current.chat.id, "Compare the release notes with present.txt.")
      const result = yield* current.prompt.loop({ sessionID: current.chat.id })

      expect(scripted.calls).toBe(3)
      expect(JSON.stringify(scripted.inputs[1].messages)).toContain("https://example.test/release-notes")
      expect(scripted.inputs[1].tools).toContain("read")
      expect(JSON.stringify(scripted.inputs[2].messages.at(-1)?.content)).toContain("found it")
      expect(result.parts).toContainEqual(expect.objectContaining({ type: "text", text: "They match." }))
    }),
  { config: cfg },
)

scriptedIt.instance(
  "loop continues after a hosted web search preview with no text",
  () =>
    Effect.gen(function* () {
      yield* script(
        [LLMEvent.stepStart({ index: 0 }), ...hostedSearch("web_search_preview"), ...emptyTurn().slice(1)],
        spokenTurn("Published."),
      )
      const current = yield* boot()
      yield* user(current.chat.id, "Are the release notes published?")
      const result = yield* current.prompt.loop({ sessionID: current.chat.id })

      expect(scripted.calls).toBe(2)
      expect(result.parts).toContainEqual(expect.objectContaining({ type: "text", text: "Published." }))
    }),
  { config: cfg },
)

scriptedIt.instance(
  "loop stops after a hosted web search with a final answer",
  () =>
    Effect.gen(function* () {
      yield* script([
        LLMEvent.stepStart({ index: 0 }),
        ...hostedSearch("web_search"),
        ...spokenTurn("Published.").slice(1),
      ])
      const current = yield* boot()
      yield* user(current.chat.id, "Are the release notes published?")
      const result = yield* current.prompt.loop({ sessionID: current.chat.id })

      expect(scripted.calls).toBe(1)
      expect(result.parts).toContainEqual(expect.objectContaining({ type: "text", text: "Published." }))
    }),
  { config: cfg },
)

scriptedIt.instance(
  "loop resumes from a saved tool result if the connection drops before the step finishes",
  () =>
    Effect.gen(function* () {
      yield* script(
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-1", name: "write", input: { filePath: "notes.txt", content: "note" } }),
          LLMEvent.toolResult({ id: "call-1", name: "write", result: { type: "text", value: "saved-once" } }),
          LLMEvent.providerError({ message: "connection lost" }),
        ],
        spokenTurn("Saved."),
      )
      const current = yield* boot()
      yield* user(current.chat.id, "Write the note once.")
      const result = yield* current.prompt.loop({ sessionID: current.chat.id })

      expect(scripted.calls).toBe(2)
      const history = scripted.inputs[1].messages
      expect(history.at(-1)?.role).toBe("tool")
      expect(JSON.stringify(history.at(-1)?.content)).toContain("saved-once")
      expect(result.parts).toContainEqual(expect.objectContaining({ type: "text", text: "Saved." }))
    }),
  { config: cfg },
)

scriptedIt.instance(
  "loop does not repeat an unsettled write after a clean stream ends",
  () =>
    Effect.gen(function* () {
      yield* script(
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-1", name: "write", input: { filePath: "notes.txt", content: "note" } }),
        ],
        spokenTurn("This request should not run."),
      )
      const current = yield* boot()
      yield* user(current.chat.id, "Write the note once.")
      const result = yield* current.prompt.loop({ sessionID: current.chat.id })

      expect(scripted.calls).toBe(1)
      expect(result.info).toMatchObject({ error: { data: { message: expect.stringContaining("Check its outcome") } } })
      expect(result.parts.find((part) => part.type === "tool")?.state).toMatchObject({
        status: "error",
        metadata: { interrupted: true },
      })
    }),
  { config: cfg },
)

scriptedIt.instance(
  "loop does not retry a disconnected tool call whose outcome is unknown",
  () =>
    Effect.gen(function* () {
      yield* script(
        [
          LLMEvent.stepStart({ index: 0 }),
          LLMEvent.toolCall({ id: "call-1", name: "write", input: { filePath: "notes.txt", content: "note" } }),
          LLMEvent.providerError({ message: "connection lost" }),
        ],
        spokenTurn("This request should not run."),
      )
      const current = yield* boot()
      yield* user(current.chat.id, "Write the note once.")
      const result = yield* current.prompt.loop({ sessionID: current.chat.id })

      expect(scripted.calls).toBe(1)
      expect(result.info).toMatchObject({ error: { data: { message: expect.stringContaining("connection lost") } } })
      expect(result.parts.find((part) => part.type === "tool")?.state).toMatchObject({
        status: "error",
        metadata: { interrupted: true },
      })
    }),
  { config: cfg },
)

scriptedIt.instance(
  "loop surfaces an error when the provider only ever returns empty turns",
  () =>
    Effect.gen(function* () {
      // Retries are bounded: once they are spent, say the provider returned
      // nothing instead of spinning forever or going quietly idle.
      yield* script()
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({
        title: "Always empty",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })

      const result = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "hello" }],
      })

      expect(scripted.calls).toBe(9)
      expect(result.info.role).toBe("assistant")
      if (result.info.role === "assistant")
        expect(result.info.error).toMatchObject({ data: { message: expect.stringContaining("empty response") } })
    }),
  { config: cfg },
  60_000,
)

scriptedIt.instance(
  "loop retries a provider-rejected Edit call with explicit newString guidance",
  () =>
    Effect.gen(function* () {
      yield* script(spokenTurn(EDIT_MISSING_NEW_STRING_WARNING), spokenTurn("recovered"))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({
        title: "Provider rejected Edit",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })

      const result = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "edit the file" }],
      })

      expect(scripted.calls).toBe(2)
      const retry = scripted.inputs[1]?.messages.at(-1)
      expect(retry?.role).toBe("user")
      expect(String(retry?.content)).toContain('required field "newString" was missing')
      expect(String(retry?.content)).toContain('newString as an explicit empty string ("")')
      expect(result.parts.some((part) => part.type === "text" && part.text === "recovered")).toBe(true)
    }),
  { config: cfg },
  30_000,
)

scriptedIt.instance(
  "loop retries the provider Edit warning at most once",
  () =>
    Effect.gen(function* () {
      yield* script(spokenTurn(EDIT_MISSING_NEW_STRING_WARNING), spokenTurn(EDIT_MISSING_NEW_STRING_WARNING))
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({ title: "Repeated provider Edit warning" })

      const result = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "edit the file" }],
      })

      expect(scripted.calls).toBe(2)
      expect(result.parts.some((part) => part.type === "text" && part.text === EDIT_MISSING_NEW_STRING_WARNING)).toBe(
        true,
      )
    }),
  { config: cfg },
  30_000,
)

const startClarification = Effect.fn("test.startClarification")(function* (input?: {
  requireApproval?: boolean
  withHistory?: boolean
}) {
  const server = yield* useServerConfig(providerCfg)
  const current = yield* boot()
  const question = yield* Question.Service
  const fs = yield* FSUtil.Service
  const sessionID = current.chat.id
  const filePath = path.join(server.dir, "draft.txt")
  if (input?.withHistory) yield* seed(sessionID, { finish: "stop" })
  if (input?.requireApproval) {
    yield* current.sessions.setPermission({
      sessionID,
      permission: [{ permission: "edit", pattern: "*", action: "ask" }],
    })
  }
  yield* server.llm.tool("question", {
    questions: [{ header: "Author", question: "Whose name should go on the draft?", options: [] }],
  })
  const gate = defer<void>()
  yield* server.llm.push(reply().wait(gate.promise).tool("write", { filePath, content: "Untitled draft" }))
  yield* server.llm.text("The draft is ready.")
  yield* user(sessionID, "Create a draft and ask for the author name.")
  const fiber = yield* current.prompt.loop({ sessionID }).pipe(Effect.forkChild)
  yield* Effect.addFinalizer(() => current.prompt.cancel(sessionID))
  yield* Effect.addFinalizer(() => Effect.sync(() => gate.resolve()))
  yield* awaitWithTimeout(server.llm.wait(2), "The question blocked independent work", "5 seconds")
  const requests = yield* question.list()
  expect(requests).toHaveLength(1)
  const request = requests[0]
  expect(request.sessionID).toBe(sessionID)
  const messages = yield* current.sessions.messages({ sessionID })
  const part = messages.flatMap((item) => item.parts).find((part) => part.type === "tool" && part.tool === "question")
  if (part?.type !== "tool") throw new Error("Missing question call")
  expect(request.tool).toEqual({ messageID: part.messageID, callID: part.callID })
  return {
    sessionID,
    question,
    requestID: request.id,
    llm: server.llm,
    continueWrite: gate.resolve,
    draft: fs.readFileStringSafe(filePath),
    messages: current.sessions.messages({ sessionID }),
    part: current.sessions.getPart({ sessionID, messageID: part.messageID, partID: part.id }),
    assertNotBusy: current.run.assertNotBusy(sessionID),
    cancel: current.prompt.cancel(sessionID),
    done: awaitWithTimeout(Fiber.join(fiber), "The original question session did not finish"),
  }
})

const pendingClarification = Effect.fn("test.pendingClarification")(function* () {
  const pending = yield* startClarification()
  pending.continueWrite()
  // Wait for the assistant's stop to be persisted before replying or interrupting the run.
  yield* pollWithTimeout(
    pending.messages.pipe(
      Effect.map((messages) =>
        messages.find(({ info }) => info.role === "assistant" && info.finish === "stop" && info.time.completed),
      ),
    ),
    "The session did not finish independent work with its question still pending",
  )
  expect(yield* pending.draft).toBe("Untitled draft")
  expect(yield* pending.llm.calls).toBe(3)
  expect(yield* pending.question.list()).toHaveLength(1)
  expect(yield* pending.part).toMatchObject({ state: { metadata: { pending: true } } })
  expect(Exit.isFailure(yield* Effect.exit(pending.assertNotBusy))).toBe(true)
  return pending
})

desktop.instance(
  "desktop clarification answered during independent work reaches the very next provider turn",
  () =>
    Effect.gen(function* () {
      const pending = yield* startClarification()
      const author = "Farah Singh 592"
      yield* pending.question.reply({ requestID: pending.requestID, answers: [[author]] })
      pending.continueWrite()
      yield* pending.done
      const requests = yield* pending.llm.inputs
      expect(requests).toHaveLength(3)
      expect(JSON.stringify(requests[2].messages)).toContain(author)
      expect(yield* pending.draft).toBe("Untitled draft")
      expect(yield* pending.question.list()).toHaveLength(0)
      expect(yield* pending.part).toMatchObject({ state: { status: "completed", metadata: { answers: [[author]] } } })
    }),
  15_000,
)

mobile.instance(
  "mobile clarification carries an answer across overflow replay when the question falls out of context",
  () =>
    Effect.gen(function* () {
      const pending = yield* startClarification({ withHistory: true })
      pending.continueWrite()
      yield* awaitWithTimeout(pending.llm.wait(3), "Independent work never finished", "5 seconds")
      const author = "Mira Bhat 392"
      yield* pending.llm.error(413, { error: { message: "request entity too large" } })
      yield* pending.llm.text("Prior chat summary.")
      yield* pending.llm.textMatch((hit) => JSON.stringify(hit.body.messages).includes(author), "Got the author.")
      yield* pending.question.reply({ requestID: pending.requestID, answers: [[author]] })
      const result = yield* pending.done
      expect(result.parts.some((part) => part.type === "text" && part.text === "Got the author.")).toBe(true)
      const requests = yield* pending.llm.inputs
      expect(requests).toHaveLength(6)
      expect(JSON.stringify(requests[3].messages)).toContain(author)
      expect(JSON.stringify(requests[4].messages)).not.toContain(author)
      expect(JSON.stringify(requests[5].messages)).toContain(author)
      expect(yield* pending.question.list()).toHaveLength(0)
    }),
  15_000,
)

mobile.instance(
  "mobile clarification prepares a PDF while waiting for the alarm time and offers one alarm after the reply",
  () =>
    Effect.gen(function* () {
      const server = yield* useServerConfig(providerCfg)
      const current = yield* boot()
      const question = yield* Question.Service
      const sessionID = current.chat.id
      const pdf = { title: "Travel checklist", content: "Pack passport\nCharge phone" }
      const alarm = { hour: 18, minute: 35, label: "Leave for the airport" }
      const time = "6:35 PM"
      yield* server.llm.tool("question", {
        questions: [{ header: "Alarm time", question: "When should the alarm ring?", options: [] }],
      })
      yield* server.llm.tool("create_pdf", pdf)
      yield* server.llm.text("Tap Save PDF for the checklist. I still need the alarm time.")
      yield* server.llm.toolMatch((hit) => JSON.stringify(hit.body.messages).includes(time), "set_alarm", alarm)
      yield* server.llm.textMatch(
        (hit) => JSON.stringify(hit.body.messages).includes("Open Clock"),
        "Tap Open Clock to review the 18:35 alarm.",
      )
      yield* user(sessionID, "Make a PDF checklist to pack my passport and charge my phone, and set an airport alarm.")
      const fiber = yield* current.prompt.loop({ sessionID }).pipe(Effect.forkChild)
      yield* Effect.addFinalizer(() => current.prompt.cancel(sessionID))
      const history = current.sessions.messages({ sessionID })
      const tools = history.pipe(
        Effect.map((messages) => messages.flatMap((message) => message.parts).filter((part) => part.type === "tool")),
      )
      yield* pollWithTimeout(
        history.pipe(
          Effect.map((messages) =>
            messages.find(({ info }) => info.role === "assistant" && info.finish === "stop" && info.time.completed),
          ),
        ),
        "The missing alarm time blocked PDF preparation",
      )
      expect(yield* server.llm.calls).toBe(3)
      expect(Exit.isFailure(yield* Effect.exit(current.run.assertNotBusy(sessionID)))).toBe(true)
      const requests = yield* question.list()
      expect(requests).toHaveLength(1)
      expect(requests[0].sessionID).toBe(sessionID)
      const before = yield* tools
      expect(before.map((part) => part.tool)).toEqual(["question", "create_pdf"])
      expect(before[0].state).toMatchObject({ metadata: { pending: true } })
      expect(before[1].state).toMatchObject({
        status: "completed",
        input: pdf,
        metadata: { action: "create_pdf" },
        output: expect.stringMatching(/Save PDF.*No file has been saved/i),
      })

      yield* question.reply({ requestID: requests[0].id, answers: [[time]] })
      const result = yield* awaitWithTimeout(Fiber.join(fiber), "The alarm did not resume after the reply", "5 seconds")
      const after = yield* tools
      expect(after.map((part) => part.tool)).toEqual(["question", "create_pdf", "set_alarm"])
      expect(after[0].state).toMatchObject({ metadata: { pending: false, answers: [[time]] } })
      expect(after[1].id).toBe(before[1].id)
      expect(after[2].state).toMatchObject({
        status: "completed",
        title: "18:35",
        input: alarm,
        metadata: { action: "set_alarm" },
        output: expect.stringMatching(/review.*Open Clock.*Do not claim it is set/i),
      })
      expect(yield* question.list()).toHaveLength(0)
      expect(yield* server.llm.calls).toBe(5)
      expect(result.parts.some((part) => part.type === "text" && part.text.includes("Open Clock"))).toBe(true)
    }),
  15_000,
)

mobile.instance(
  "mobile clarification replies do not approve a pending file write",
  () =>
    Effect.gen(function* () {
      const permission = yield* Permission.Service
      const pending = yield* startClarification({ requireApproval: true })
      pending.continueWrite()
      const approval = yield* pollWithTimeout(
        permission.list().pipe(Effect.map((items) => items.find((item) => item.permission === "edit"))),
        "The file write did not ask for approval",
      )
      expect(yield* pending.question.list()).toHaveLength(1)
      yield* pending.question.reply({ requestID: pending.requestID, answers: [["Arun Bose 651"]] })
      expect(yield* pending.question.list()).toHaveLength(0)
      expect(yield* permission.list()).toEqual([approval])
      expect(yield* pending.draft).toBeUndefined()
      expect(yield* pending.llm.calls).toBe(2)
      yield* permission.reply({ requestID: approval.id, reply: "once" })
      yield* pending.done
      expect(yield* pending.draft).toBe("Untitled draft")
      expect(yield* permission.list()).toHaveLength(0)
      expect(yield* pending.llm.calls).toBe(3)
    }),
  15_000,
)

mobile.instance(
  "mobile clarification lets work finish, then resumes the same loop on reply",
  () =>
    Effect.gen(function* () {
      const pending = yield* pendingClarification()
      const author = "Evelyn Park 834"
      yield* pending.llm.textMatch((hit) => JSON.stringify(hit.body.messages).includes(author), "Author confirmed.")
      yield* pending.question.reply({ requestID: pending.requestID, answers: [[author]] })
      const result = yield* pending.done
      expect(yield* pending.llm.calls).toBe(4)
      expect(result.parts.some((part) => part.type === "text" && part.text === "Author confirmed.")).toBe(true)
      expect(yield* pending.question.list()).toHaveLength(0)
      expect(yield* pending.part).toMatchObject({ state: { status: "completed", metadata: { answers: [[author]] } } })
    }),
  15_000,
)

desktop.instance(
  "desktop clarification remains open when a new user message wakes the waiting loop",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const pending = yield* pendingClarification()
      const text = "What is the progress of the draft?"
      const progress = "Draft saved, waiting for the author."
      yield* pending.llm.textMatch((hit) => JSON.stringify(hit.body.messages).includes(text), progress)
      const followup = yield* prompt
        .prompt({
          sessionID: pending.sessionID,
          agent: "build",
          model: ref,
          tools: { edit: false },
          parts: [{ type: "text", text }],
        })
        .pipe(Effect.forkChild)
      yield* pollWithTimeout(
        pending.messages.pipe(
          Effect.map((messages) =>
            messages.find(({ parts }) => parts.some((part) => part.type === "text" && part.text === progress)),
          ),
        ),
        "A new message did not wake the session while the original question was open",
      )
      expect(yield* pending.llm.calls).toBe(4)
      expect((yield* pending.question.list()).map((request) => request.id)).toEqual([pending.requestID])
      const author = "Silvia Brown 251"
      yield* pending.llm.textMatch((hit) => JSON.stringify(hit.body.messages).includes(author), "Name received.")
      yield* pending.question.reply({ requestID: pending.requestID, answers: [[author]] })
      const result = yield* pending.done
      const joined = yield* awaitWithTimeout(Fiber.join(followup), "The follow-up prompt did not finish")
      expect(joined.info.id).toBe(result.info.id)
      expect(result.parts.some((part) => part.type === "text" && part.text === "Name received.")).toBe(true)
      const requests = (yield* pending.llm.inputs) as Array<{ tools: Array<{ function: { name: string } }> }>
      expect(requests).toHaveLength(5)
      expect(requests[0].tools.map((tool) => tool.function.name)).toContain("write")
      for (const request of requests.slice(3)) {
        const names = request.tools.map((tool) => tool.function.name)
        expect(names).not.toContain("write")
        expect(names).not.toContain("edit")
        expect(names).not.toContain("apply_patch")
      }
      expect(yield* pending.question.list()).toHaveLength(0)
    }),
  15_000,
)

desktop.instance(
  "desktop clarification cancels at handoff and rejects a late reply without another provider turn",
  () =>
    Effect.gen(function* () {
      const pending = yield* pendingClarification()
      yield* pending.cancel
      yield* pending.done
      expect(yield* pending.question.list()).toHaveLength(0)
      expect(yield* pending.part).toMatchObject({
        state: { metadata: { pending: false, dismissed: true, answers: [] } },
      })
      const late = yield* Effect.exit(pending.question.reply({ requestID: pending.requestID, answers: [["Late"]] }))
      if (Exit.isSuccess(late)) throw new Error("A canceled question accepted a reply")
      expect(Cause.squash(late.cause)).toBeInstanceOf(Question.NotFoundError)
      expect(yield* pending.llm.calls).toBe(3)
    }),
  15_000,
)

desktop.instance(
  "desktop clarification dismissal resumes once without offering another question",
  () =>
    Effect.gen(function* () {
      const pending = yield* pendingClarification()
      yield* pending.llm.text("Saved without an author.")
      yield* pending.question.reject(pending.requestID)
      const result = yield* pending.done
      expect(result.parts.some((part) => part.type === "text" && part.text === "Saved without an author.")).toBe(true)
      expect(yield* pending.question.list()).toHaveLength(0)
      expect(yield* pending.part).toMatchObject({
        state: { metadata: { pending: false, dismissed: true, answers: [] } },
      })
      const requests = (yield* pending.llm.inputs) as Array<{ tools: Array<{ function: { name: string } }> }>
      expect(requests).toHaveLength(4)
      expect(requests[0].tools.map((item) => item.function.name)).toContain("question")
      expect(requests[3].tools.map((item) => item.function.name)).not.toContain("question")
    }),
  15_000,
)

desktop.instance("Responses replays local tool_search as a function on the next step and later requests", () =>
  Effect.gen(function* () {
    const server = yield* useServerConfig((url) => ({
      provider: { test: { ...providerCfg(url).provider.test, npm: "@ai-sdk/openai" } },
    }))
    const current = yield* boot()
    const sessionID = current.chat.id
    const query = { query: "select:read", limit: 1 }
    yield* server.llm.tool("tool_search", query)
    yield* server.llm.text("I found read.")
    yield* user(sessionID, "Find the tool for reading a file.")
    yield* current.prompt.loop({ sessionID })

    yield* server.llm.text("It was read.")
    yield* current.prompt.prompt({
      sessionID,
      model: ref,
      tools: { tool_search: false },
      parts: [{ type: "text", text: "Which one did you find?" }],
    })

    const hits = yield* server.llm.hits
    expect(hits).toHaveLength(3)
    expect(hits[0].body.tools).toContainEqual(expect.objectContaining({ type: "function", name: "tool_search" }))
    for (const hit of hits.slice(1)) {
      expect(hit.url.pathname).toBe("/v1/responses")
      expect(hit.body.input).toContainEqual(
        expect.objectContaining({
          type: "function_call",
          call_id: "call_1",
          name: "tool_search",
          arguments: JSON.stringify(query),
        }),
      )
      expect(hit.body.input).toContainEqual(
        expect.objectContaining({
          type: "function_call_output",
          call_id: "call_1",
          output: expect.stringContaining('"name":"read"'),
        }),
      )
    }
  }),
)

it.instance(
  "a midstream server error after a real write sends its result forward exactly once",
  () =>
    Effect.gen(function* () {
      const server = yield* useServerConfig(providerCfg)
      const current = yield* boot()
      const sessionID = current.chat.id
      const filePath = path.join(server.dir, "receipt.txt")
      const response = reply().tool("write", { filePath, content: "one receipt" }).item()
      if (response.type !== "sse") throw new Error("Expected stream")
      const gate = defer<void>()
      yield* server.llm.push(
        raw({
          head: [...response.head, ...response.tail],
          wait: gate.promise,
          tail: [{ error: { code: "server_error", type: "server_error", message: "connection lost" } }],
        }),
      )
      yield* server.llm.text("File saved.")
      yield* user(sessionID, "Write a receipt.")
      const fiber = yield* current.prompt.loop({ sessionID }).pipe(Effect.forkChild)
      yield* Effect.addFinalizer(() => current.prompt.cancel(sessionID))
      yield* Effect.addFinalizer(() => Effect.sync(() => gate.resolve()))
      const calls = current.sessions
        .messages({ sessionID })
        .pipe(Effect.map((rows) => rows.flatMap((row) => row.parts).filter((part) => part.type === "tool")))
      yield* pollWithTimeout(
        calls.pipe(Effect.map((parts) => parts.find((part) => part.state.status === "completed"))),
        "Write never completed",
        "5 seconds",
      )
      gate.resolve()
      const answer = yield* awaitWithTimeout(Fiber.join(fiber), "No final answer", "8 seconds")
      expect(yield* Effect.promise(() => Bun.file(filePath).text())).toBe("one receipt")
      expect(yield* calls).toHaveLength(1)
      const hits = yield* server.llm.hits
      expect(hits).toHaveLength(2)
      const sent = hits[1].body.messages as Array<{ role: string; tool_call_id?: string }>
      expect(sent.filter((msg) => msg.role === "tool")).toMatchObject([{ tool_call_id: "call_1" }])
      expect(answer.parts).toContainEqual(expect.objectContaining({ type: "text", text: "File saved." }))
    }),
  20_000,
)

it.instance("repeated failed reads prompt a different approach and allow a corrected call", () =>
  Effect.gen(function* () {
    const server = yield* useServerConfig(providerCfg)
    const current = yield* boot()
    const sessionID = current.chat.id
    const filePath = path.join(server.dir, "missing.txt")
    const actual = path.join(server.dir, "present.txt")
    yield* writeText(actual, "found it")
    yield* server.llm.tool("read", { filePath, limit: 10 })
    yield* server.llm.tool("read", { limit: 10, filePath })
    yield* server.llm.toolMatch((hit) => JSON.stringify(hit.body.messages).includes("failed twice"), "read", {
      filePath: actual,
    })
    yield* server.llm.textMatch((hit) => JSON.stringify(hit.body.messages).includes("found it"), "Recovered.")
    yield* user(sessionID, "Find and read the file.")
    const result = yield* current.prompt.loop({ sessionID })
    expect(result.parts).toContainEqual(expect.objectContaining({ type: "text", text: "Recovered." }))
    expect(yield* server.llm.calls).toBe(4)
  }),
)

it.instance("persistent identical tool failures end in a tool-free explanation", () =>
  Effect.gen(function* () {
    const server = yield* useServerConfig(providerCfg)
    const current = yield* boot()
    const sessionID = current.chat.id
    const filePath = path.join(server.dir, "missing.txt")
    for (let i = 0; i < 3; i++) yield* server.llm.tool("read", { filePath })
    yield* server.llm.text("File unavailable.")
    yield* user(sessionID, "Read the file.")
    yield* current.prompt.loop({ sessionID })
    const hits = yield* server.llm.hits
    expect(hits).toHaveLength(4)
    expect(hits[3].body.tools ?? []).toHaveLength(0)
    expect(JSON.stringify(hits[3].body.messages)).toContain("same failed call")
  }),
)

it.instance("an empty response after three failed reads keeps tools paused until the next request", () =>
  Effect.gen(function* () {
    const server = yield* useServerConfig(providerCfg)
    const current = yield* boot()
    const sessionID = current.chat.id
    const filePath = path.join(server.dir, "missing.txt")
    for (let i = 0; i < 3; i++) yield* server.llm.tool("read", { filePath })
    yield* server.llm.push(reply().stop())
    yield* server.llm.text("File unavailable.")
    yield* user(sessionID, "Read the file.")
    yield* current.prompt.loop({ sessionID })

    yield* writeText(filePath, "available now")
    yield* server.llm.tool("read", { filePath })
    yield* server.llm.textMatch((hit) => JSON.stringify(hit.body.messages).includes("available now"), "Found it.")
    yield* user(sessionID, "The file exists now. Try again.")
    const answer = yield* current.prompt.loop({ sessionID })
    const hits = yield* server.llm.hits
    expect(hits).toHaveLength(7)
    expect(hits[3].body.tools ?? []).toHaveLength(0)
    expect(hits[4].body.tools ?? []).toHaveLength(0)
    expect(JSON.stringify(hits[4].body.messages)).toContain("same failed call")
    expect(hits[5].body.tools).toBeDefined()
    expect(answer.parts).toContainEqual(expect.objectContaining({ type: "text", text: "Found it." }))
  }),
)

scriptedIt.instance(
  "reordered parallel failures count as repeated across empty and truncated turns",
  () =>
    Effect.gen(function* () {
      yield* script(
        readTurn("a", "b"),
        emptyTurn(),
        readTurn("b", "a"),
        readTurn("a", "b"),
        [
          ...spokenTurn("The files").slice(0, -2),
          LLMEvent.stepFinish({ index: 0, reason: "length" }),
          LLMEvent.finish({ reason: "length" }),
        ],
        spokenTurn("are missing."),
      )
      const current = yield* boot()
      yield* user(current.chat.id, "Find both files.")
      yield* current.prompt.loop({ sessionID: current.chat.id })
      expect(scripted.calls).toBe(6)
      expect(scripted.inputs[3].messages.at(-1)?.content).toContain("failed twice")
      expect(scripted.inputs[3].tools).toContain("read")
      expect(scripted.inputs[4].tools).toHaveLength(0)
      expect(scripted.inputs[5].tools).toHaveLength(0)
    }),
  { config: cfg },
)

scriptedIt.instance(
  "a provider that keeps calling tools after a pause cannot restart the failed loop",
  () =>
    Effect.gen(function* () {
      yield* script(
        readTurn("a"),
        readTurn("a"),
        readTurn("a"),
        readTurn("b"),
        readTurn("c"),
        spokenTurn("These tools should stay disabled."),
      )
      const current = yield* boot()
      yield* user(current.chat.id, "Read a file.")
      const result = yield* current.prompt.loop({ sessionID: current.chat.id })
      expect(scripted.inputs[3].tools).toHaveLength(0)
      expect(scripted.inputs[4].tools).toHaveLength(0)
      expect(scripted.calls).toBe(5)
      expect(result.info).toMatchObject({
        error: { data: { message: expect.stringContaining("tools were disabled") } },
      })
    }),
  { config: cfg },
)

scriptedIt.instance(
  "a changed batch or a successful parallel read breaks a failed streak",
  () =>
    Effect.gen(function* () {
      yield* script(
        readTurn("a", "b"),
        readTurn("b", "a"),
        readTurn("a", "a"),
        readTurn("a", "a"),
        readTurn("a", "present.txt"),
        readTurn("a", "a"),
        spokenTurn("Only one file was found."),
      )
      const current = yield* boot()
      yield* user(current.chat.id, "Find the files.")
      yield* current.prompt.loop({ sessionID: current.chat.id })
      expect(scripted.calls).toBe(7)
      expect(scripted.inputs.every((input) => input.tools.includes("read"))).toBe(true)
      expect(scripted.inputs.map((input) => String(input.messages.at(-1)?.content).includes("failed twice"))).toEqual([
        false,
        false,
        true,
        false,
        true,
        false,
        false,
      ])
    }),
  { config: cfg },
)

it.instance("ignoring the final step cannot dispatch writes or keep requesting more actions", () =>
  Effect.gen(function* () {
    const server = yield* useServerConfig((url) => ({ ...providerCfg(url), agent: { build: { steps: 1 } } }))
    const current = yield* boot()
    const sessionID = current.chat.id
    const filePath = path.join(server.dir, "never-write.txt")
    yield* server.llm.tool("write", { filePath, content: "one" })
    yield* server.llm.tool("write", { filePath, content: "two" })
    yield* server.llm.text("Tool was ignored.")
    yield* user(sessionID, "Explain what happened.")
    const result = yield* current.prompt.loop({ sessionID })
    expect(yield* Effect.promise(() => Bun.file(filePath).exists())).toBe(false)
    expect(yield* server.llm.calls).toBe(2)
    expect(result.info).toMatchObject({ error: { data: { message: expect.stringContaining("tools were disabled") } } })
  }),
)

it.instance("the configured last step disables tools and leaves a user message last", () =>
  Effect.gen(function* () {
    const server = yield* useServerConfig((url) => ({ ...providerCfg(url), agent: { build: { steps: 2 } } }))
    const current = yield* boot()
    const sessionID = current.chat.id
    yield* server.llm.tool("read", { filePath: path.join(server.dir, "trapgaint.json") })
    yield* server.llm.text("Reached the step limit.")
    yield* user(sessionID, "Check configuration.")
    yield* current.prompt.loop({ sessionID })
    const hits = yield* server.llm.hits
    expect(hits).toHaveLength(2)
    expect(hits[0].body.tools).toBeDefined()
    expect(hits[1].body.tools ?? []).toHaveLength(0)
    expect((hits[1].body.messages as Array<{ role: string }>).at(-1)?.role).toBe("user")
  }),
)

it.instance("a misspelled tool suggests a correction and only the model's retry writes a file", () =>
  Effect.gen(function* () {
    const server = yield* useServerConfig(providerCfg)
    const fs = yield* FSUtil.Service
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Correct a tool name",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    const original = path.join(server.dir, "unconfirmed.txt")
    const corrected = path.join(server.dir, "notes.txt")
    yield* server.llm.tool("writ", { filePath: original, content: "Do not dispatch a guess" })
    yield* server.llm.toolMatch(
      (hit) => {
        const messages = hit.body.messages as Array<{ role: string; content: string }>
        const feedback = messages.findLast((message) => message.role === "tool")?.content
        return /available definitions for [^.\n]*\bwrite\b/.test(feedback ?? "")
      },
      "write",
      { filePath: corrected, content: "Meeting notes" },
    )
    yield* server.llm.text("Saved the notes.")
    const result = yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      model: ref,
      parts: [{ type: "text", text: "Create notes.txt." }],
    })

    expect(yield* server.llm.calls).toBe(3)
    expect(yield* fs.existsSafe(original)).toBe(false)
    expect(yield* fs.readFileStringSafe(corrected)).toBe("Meeting notes")
    expect(result.parts.some((part) => part.type === "text" && part.text === "Saved the notes.")).toBe(true)
  }),
)

mobile.instance(
  "mobile build reviews unfinished work once and ignores the stale list on the next request",
  () =>
    Effect.gen(function* () {
      const server = yield* useServerConfig(providerCfg)
      const current = yield* boot()
      const sessionID = current.chat.id
      const fs = yield* FSUtil.Service
      const filePath = path.join(server.dir, "note.txt")
      yield* server.llm.tool("todowrite", {
        todos: [{ content: "Write a note", status: "in_progress", priority: "high" }],
      })
      yield* server.llm.text("I made a list.")
      yield* server.llm.toolMatch((hit) => JSON.stringify(hit.body.messages).includes("unfinished work"), "write", {
        filePath,
        content: "Done",
      })
      yield* server.llm.text("Note saved.")
      yield* user(sessionID, "Write a note and check the result.")
      yield* current.prompt.loop({ sessionID })
      expect(yield* fs.readFileStringSafe(filePath)).toBe("Done")
      expect(yield* server.llm.calls).toBe(4)

      yield* server.llm.text("I saved the note.")
      yield* user(sessionID, "What did you save?")
      yield* current.prompt.loop({ sessionID })
      expect(yield* server.llm.calls).toBe(5)
    }),
  15_000,
)

desktop.instance(
  "desktop build respects the latest completed checklist and does not review it again",
  () =>
    Effect.gen(function* () {
      const server = yield* useServerConfig(providerCfg)
      const current = yield* boot()
      const sessionID = current.chat.id
      for (const status of ["pending", "completed"]) {
        yield* server.llm.tool("todowrite", { todos: [{ content: "Review this line", status, priority: "high" }] })
      }
      yield* server.llm.text("Reviewed.")
      yield* user(sessionID, "Review this line.")
      yield* current.prompt.loop({ sessionID })
      expect(yield* server.llm.calls).toBe(3)
    }),
  15_000,
)

mobile.instance(
  "mobile build recovers from a silent shell failure using workspace file tools",
  () =>
    Effect.gen(function* () {
      const server = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const fs = yield* FSUtil.Service
      const session = yield* sessions.create({
        title: "Mobile workspace",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      const filePath = "notes.txt"
      yield* server.llm.tool("bash", { command: "exit 7", description: "Generate notes" })
      yield* server.llm.tool("write", { filePath, content: "Draft itinerary" })
      yield* server.llm.tool("edit", { filePath, oldString: "Draft", newString: "Approved" })
      yield* server.llm.tool("read", { filePath })
      yield* server.llm.text("Saved and verified the notes.")

      const result = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        model: ref,
        parts: [{ type: "text", text: "Create notes.txt and verify the final version." }],
      })

      const requests = (yield* server.llm.inputs) as Array<{
        messages: Array<{ role: string; content: string }>
        tools: Array<{ function: { name: string } }>
      }>
      expect(requests).toHaveLength(5)
      const system = requests[0].messages
        .filter((message) => message.role === "system")
        .map((message) => message.content)
        .join("\n")
      expect(system).toContain(`Working directory: ${server.dir}`)
      expect(system).toContain(`Workspace root folder: ${server.dir}`)
      expect(system).toContain("Is directory a git repo: no")
      expect(system).toContain("Platform: Android")
      expect(requests[0].tools.map((tool) => tool.function.name)).toEqual(
        expect.arrayContaining(["bash", "write", "edit", "read", "create_pdf", "set_alarm", "question"]),
      )
      expect(requests[1].messages.findLast((message) => message.role === "tool")?.content).toContain("exit code 7")
      expect(requests[4].messages.findLast((message) => message.role === "tool")?.content).toContain(
        "Approved itinerary",
      )
      expect(yield* fs.readFileStringSafe(path.join(server.dir, filePath))).toBe("Approved itinerary")
      expect(result.parts.some((part) => part.type === "text" && part.text === "Saved and verified the notes.")).toBe(
        true,
      )
    }),
  { git: false },
  30_000,
)

it.instance("glob tool keeps instance context during prompt runs", () =>
  Effect.gen(function* () {
    const { dir, llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Glob context",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    const file = path.join(dir, "probe.txt")
    yield* writeText(file, "probe")

    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "find text files" }],
    })
    yield* llm.tool("glob", { pattern: "**/*.txt" })
    yield* llm.text("done")

    const result = yield* prompt.loop({ sessionID: session.id })
    expect(result.info.role).toBe("assistant")

    const msgs = yield* MessageV2.filterCompactedEffect(session.id)
    const tool = msgs
      .flatMap((msg) => msg.parts)
      .find(
        (part): part is CompletedToolPart =>
          part.type === "tool" && part.tool === "glob" && part.state.status === "completed",
      )
    if (!tool) return

    expect(tool.state.output).toContain(file)
    expect(tool.state.output).not.toContain("No context found for instance")
    expect(result.parts.some((part) => part.type === "text" && part.text === "done")).toBe(true)
  }),
)

it.instance("loop continues when finish is stop but assistant has tool parts", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({
      title: "Pinned",
      permission: [{ permission: "*", pattern: "*", action: "allow" }],
    })
    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      parts: [{ type: "text", text: "hello" }],
    })
    yield* llm.push(reply().tool("first", { value: "first" }).stop())
    yield* llm.text("second")

    const result = yield* prompt.loop({ sessionID: session.id })
    expect(yield* llm.calls).toBe(2)
    expect(result.info.role).toBe("assistant")
    if (result.info.role === "assistant") {
      expect(result.parts.some((part) => part.type === "text" && part.text === "second")).toBe(true)
      expect(result.info.finish).toBe("stop")
    }
  }),
)

it.instance("failed subtask preserves metadata on error tool state", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig((url) => ({
      ...providerCfg(url),
      agent: {
        general: {
          model: "test/missing-model",
        },
      },
    }))
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* llm.tool("task", {
      description: "inspect bug",
      prompt: "look into the cache key path",
      subagent_type: "general",
    })
    yield* llm.text("done")
    const msg = yield* user(chat.id, "hello")
    yield* addSubtask(chat.id, msg.id)

    const result = yield* prompt.loop({ sessionID: chat.id })
    expect(result.info.role).toBe("assistant")
    expect(yield* llm.calls).toBe(2)

    const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
    const taskMsg = msgs.find((item) => item.info.role === "assistant" && item.info.agent === "general")
    expect(taskMsg?.info.role).toBe("assistant")
    if (!taskMsg || taskMsg.info.role !== "assistant") return

    const tool = errorTool(taskMsg.parts)
    if (!tool) return

    expect(tool.state.error).toContain("Tool execution failed")
    expect(tool.state.metadata).toBeDefined()
    expect(tool.state.metadata?.sessionId).toBeDefined()
    expect(tool.state.metadata?.model).toEqual({
      providerID: ProviderV2.ID.make("test"),
      modelID: ModelV2.ID.make("missing-model"),
    })
  }),
)

it.instance("subtask child inherits parent session external_directory allow", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({
      title: "Parent",
      permission: [{ permission: "external_directory", pattern: "/tmp/allowed/*", action: "allow" }],
    })
    yield* llm.text("done")
    const msg = yield* user(chat.id, "hello")
    yield* addSubtask(chat.id, msg.id)

    yield* prompt.loop({ sessionID: chat.id })

    const kids = yield* sessions.children(chat.id)
    expect(kids).toHaveLength(1)
    const child = kids[0]!
    const rules = child.permission ?? []
    expect(rules).toEqual(
      expect.arrayContaining([{ permission: "external_directory", pattern: "/tmp/allowed/*", action: "allow" }]),
    )
    expect(Permission.evaluate("external_directory", "/tmp/allowed/file", rules).action).toBe("allow")
    expect(Permission.evaluate("task", "anything", rules).action).toBe("deny")
  }),
)

noLLMServer.instance("prompt tools replace previous prompt tool rules", () =>
  Effect.gen(function* () {
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({ title: "Prompt tools" })

    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      tools: { bash: false },
      parts: [{ type: "text", text: "first" }],
    })
    yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      noReply: true,
      tools: { read: true },
      parts: [{ type: "text", text: "second" }],
    })

    const reloaded = yield* sessions.get(session.id)
    expect(reloaded.permission).toEqual([{ permission: "read", pattern: "*", action: "allow" }])
    expect(Permission.evaluate("bash", "anything", reloaded.permission ?? []).action).toBe("ask")
  }),
)

it.instance(
  "running subtask preserves metadata after tool-call transition",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.hang
      const msg = yield* user(chat.id, "hello")
      yield* addSubtask(chat.id, msg.id)

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)

      const tool = yield* pollWithTimeout(
        Effect.gen(function* () {
          const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
          const taskMsg = msgs.find((item) => item.info.role === "assistant" && item.info.agent === "general")
          const tool = taskMsg?.parts.find((part): part is SessionV1.ToolPart => part.type === "tool")
          if (tool?.state.status === "running" && tool.state.metadata?.sessionId) return tool
        }),
        "timed out waiting for running subtask metadata",
      )

      if (tool.state.status !== "running") return
      expect(typeof tool.state.metadata?.sessionId).toBe("string")
      expect(tool.state.title).toBeDefined()
      expect(tool.state.metadata?.model).toBeDefined()

      yield* prompt.cancel(chat.id)
      yield* Fiber.await(fiber)
    }),
  5_000,
)

it.instance(
  "running task tool preserves metadata after tool-call transition",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.tool("task", {
        description: "inspect bug",
        prompt: "look into the cache key path",
        subagent_type: "general",
      })
      yield* llm.hang
      yield* user(chat.id, "hello")

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)

      const tool = yield* pollWithTimeout(
        Effect.gen(function* () {
          const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
          const assistant = msgs.findLast((item) => item.info.role === "assistant" && item.info.agent === "build")
          const tool = assistant?.parts.find(
            (part): part is SessionV1.ToolPart => part.type === "tool" && part.tool === "task",
          )
          if (tool?.state.status === "running" && tool.state.metadata?.sessionId) return tool
        }),
        "timed out waiting for running task metadata",
      )

      if (tool.state.status !== "running") return
      expect(typeof tool.state.metadata?.sessionId).toBe("string")
      expect(tool.state.title).toBe("inspect bug")
      expect(tool.state.metadata?.model).toBeDefined()

      yield* prompt.cancel(chat.id)
      yield* Fiber.await(fiber)
    }),
  10_000,
)

it.instance(
  "loop sets status to busy then idle",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const status = yield* SessionStatus.Service

      yield* llm.hang

      const chat = yield* sessions.create({})
      yield* user(chat.id, "hi")

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* llm.wait(1)
      expect((yield* status.get(chat.id)).type).toBe("busy")
      yield* prompt.cancel(chat.id)
      yield* Fiber.await(fiber)
      expect((yield* status.get(chat.id)).type).toBe("idle")
    }),
  3_000,
)

// Cancel semantics

it.instance("cancel interrupts loop and resolves with an assistant message", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* seed(chat.id)

    yield* llm.hang

    yield* user(chat.id, "more")

    const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)
    yield* prompt.cancel(chat.id)
    const exit = yield* Fiber.await(fiber)
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      expect(exit.value.info.role).toBe("assistant")
    }
  }),
)

it.instance("cancel records MessageAbortedError on interrupted process", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* llm.hang
    yield* user(chat.id, "hello")

    const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)
    yield* prompt.cancel(chat.id)
    const exit = yield* Fiber.await(fiber)
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      const info = exit.value.info
      if (info.role === "assistant") {
        expect(info.error?.name).toBe("MessageAbortedError")
      }
    }
  }),
)

raceNoLLMServer.instance(
  "finalizes assistant when cancelled before processor creation completes",
  () =>
    Effect.gen(function* () {
      processorCreateStarted.length = 0
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          processorCreateStarted.length = 0
        }),
      )

      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Processor creation race" })

      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "first" }],
      })

      const firstCreate = defer<void>()
      processorCreateStarted.push(firstCreate.resolve)
      const first = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.promise(() => firstCreate.promise)

      yield* prompt.cancel(chat.id)
      const firstExit = yield* Fiber.await(first)
      expect(Exit.isSuccess(firstExit)).toBe(true)

      let messages = yield* sessions.messages({ sessionID: chat.id })
      const firstInterrupted = messages.at(-1)
      expect(firstInterrupted?.info.role).toBe("assistant")
      expect(firstInterrupted?.parts).toHaveLength(0)
      if (firstInterrupted?.info.role === "assistant") {
        expect(firstInterrupted.info.finish).toBeUndefined()
        expect(firstInterrupted.info.time.completed).toBeNumber()
        expect(firstInterrupted.info.error?.name).toBe("MessageAbortedError")
      }

      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "second" }],
      })

      const secondCreate = defer<void>()
      processorCreateStarted.push(secondCreate.resolve)
      const second = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.promise(() => secondCreate.promise)

      yield* prompt.cancel(chat.id)
      const secondExit = yield* Fiber.await(second)
      expect(Exit.isSuccess(secondExit)).toBe(true)

      messages = yield* sessions.messages({ sessionID: chat.id })
      const poisonMessages = messages.filter(
        (message) =>
          message.info.role === "assistant" &&
          message.parts.length === 0 &&
          !message.info.finish &&
          !message.info.time.completed &&
          !message.info.error,
      )
      expect(poisonMessages).toHaveLength(0)

      const interruptedMessages = messages.filter(
        (message) =>
          message.info.role === "assistant" &&
          message.parts.length === 0 &&
          message.info.time.completed &&
          message.info.error?.name === "MessageAbortedError",
      )
      expect(interruptedMessages).toHaveLength(2)

      const lastUser = messages.at(-2)
      const lastAssistant = messages.at(-1)
      expect(lastUser?.info.role).toBe("user")
      expect(lastAssistant?.info.role).toBe("assistant")
      if (lastUser?.info.role === "user" && lastAssistant?.info.role === "assistant") {
        expect(lastAssistant.info.parentID).toBe(lastUser?.info.id)
      }
    }),
  { config: cfg },
  3_000,
)

noLLMServer.instance(
  "cancel finalizes subtask tool state",
  () =>
    Effect.gen(function* () {
      const ready = yield* Deferred.make<void>()
      const aborted = yield* Deferred.make<void>()
      const registry = yield* ToolRegistry.Service
      const { task } = yield* registry.named()
      const original = task.execute
      task.execute = (_args, ctx) =>
        Effect.callback<never>((_resume) => {
          ctx.abort.addEventListener("abort", () => succeedVoid(aborted), { once: true })
          if (ctx.abort.aborted) succeedVoid(aborted)
          succeedVoid(ready)
          return Effect.sync(() => succeedVoid(aborted))
        })
      yield* Effect.addFinalizer(() => Effect.sync(() => void (task.execute = original)))

      const { prompt, chat } = yield* boot()
      const msg = yield* user(chat.id, "hello")
      yield* addSubtask(chat.id, msg.id)

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* awaitWithTimeout(Deferred.await(ready), "timed out waiting for task tool to start", "10 seconds")
      yield* prompt.cancel(chat.id)

      const exit = yield* Fiber.await(fiber)
      expect(Exit.isSuccess(exit)).toBe(true)
      yield* awaitWithTimeout(Deferred.await(aborted), "timed out waiting for task tool abort", "10 seconds")

      const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
      const taskMsg = msgs.find((item) => item.info.role === "assistant" && item.info.agent === "general")
      expect(taskMsg?.info.role).toBe("assistant")
      if (!taskMsg || taskMsg.info.role !== "assistant") return

      const tool = toolPart(taskMsg.parts)
      expect(tool?.type).toBe("tool")
      if (!tool) return

      expect(tool.state.status).not.toBe("running")
      expect(taskMsg.info.time.completed).toBeDefined()
      expect(taskMsg.info.finish).toBeDefined()
    }),
  { config: cfg },
  30_000,
)

it.instance(
  "cancel propagates from slash command subtask to child session",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const status = yield* SessionStatus.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.hang
      const msg = yield* user(chat.id, "hello")
      yield* addSubtask(chat.id, msg.id)

      const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* llm.wait(1)

      const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
      const taskMsg = msgs.find((item) => item.info.role === "assistant" && item.info.agent === "general")
      const tool = taskMsg ? toolPart(taskMsg.parts) : undefined
      const sessionID = tool?.state.status === "running" ? tool.state.metadata?.sessionId : undefined
      expect(typeof sessionID).toBe("string")
      if (typeof sessionID !== "string") throw new Error("missing child session id")
      const childID = SessionID.make(sessionID)
      expect((yield* status.get(childID)).type).toBe("busy")

      yield* prompt.cancel(chat.id)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isSuccess(exit)).toBe(true)

      expect((yield* status.get(chat.id)).type).toBe("idle")
      expect((yield* status.get(childID)).type).toBe("idle")
    }),
  10_000,
)

it.instance(
  "cancel with queued callers resolves all cleanly",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Pinned" })
      yield* llm.hang
      yield* user(chat.id, "hello")

      const a = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* llm.wait(1)
      const b = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.sleep(50)

      yield* prompt.cancel(chat.id)
      const [exitA, exitB] = yield* Effect.all([Fiber.await(a), Fiber.await(b)])
      expect(Exit.isSuccess(exitA)).toBe(true)
      expect(Exit.isSuccess(exitB)).toBe(true)
      if (Exit.isSuccess(exitA) && Exit.isSuccess(exitB)) {
        expect(exitA.value.info.id).toBe(exitB.value.info.id)
      }
    }),
  { git: true },
  10_000,
)

// Queue semantics

noLLMServer.instance("concurrent loop callers get same result", () =>
  Effect.gen(function* () {
    const { prompt, run, chat } = yield* boot()
    yield* seed(chat.id, { finish: "stop" })

    const [a, b] = yield* Effect.all([prompt.loop({ sessionID: chat.id }), prompt.loop({ sessionID: chat.id })], {
      concurrency: "unbounded",
    })

    expect(a.info.id).toBe(b.info.id)
    expect(a.info.role).toBe("assistant")
    yield* run.assertNotBusy(chat.id)
  }),
)

it.instance("concurrent loop callers all receive same error result", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })

    yield* llm.fail("boom")
    yield* user(chat.id, "hello")

    const [a, b] = yield* Effect.all([prompt.loop({ sessionID: chat.id }), prompt.loop({ sessionID: chat.id })], {
      concurrency: "unbounded",
    })
    expect(a.info.id).toBe(b.info.id)
    expect(a.info.role).toBe("assistant")
  }),
)

it.instance("prompt submitted during an active run is included in the next LLM input", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const gate = yield* Deferred.make<void>()
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })

    yield* llm.hold("first", deferredAsPromise(gate))
    yield* llm.text("second")

    const a = yield* prompt
      .prompt({
        sessionID: chat.id,
        agent: "build",
        model: ref,
        parts: [{ type: "text", text: "first" }],
      })
      .pipe(Effect.forkChild)

    yield* llm.wait(1)
    yield* waitForBusy(chat.id)

    const id = MessageID.ascending()
    const b = yield* prompt
      .prompt({
        sessionID: chat.id,
        messageID: id,
        agent: "build",
        model: ref,
        parts: [{ type: "text", text: "second" }],
      })
      .pipe(Effect.forkChild)

    yield* pollWithTimeout(
      sessions
        .messages({ sessionID: chat.id })
        .pipe(
          Effect.map((msgs) => (msgs.some((msg) => msg.info.role === "user" && msg.info.id === id) ? true : undefined)),
        ),
      "timed out waiting for second prompt to save",
    )

    yield* Deferred.succeed(gate, void 0)

    const [ea, eb] = yield* Effect.all([Fiber.await(a), Fiber.await(b)])
    expect(Exit.isSuccess(ea)).toBe(true)
    expect(Exit.isSuccess(eb)).toBe(true)
    expect(yield* llm.calls).toBe(2)

    const msgs = yield* sessions.messages({ sessionID: chat.id })
    const assistants = msgs.filter((msg) => msg.info.role === "assistant")
    expect(assistants).toHaveLength(2)
    const last = assistants.at(-1)
    if (!last || last.info.role !== "assistant") throw new Error("expected second assistant")
    expect(last.info.parentID).toBe(id)
    expect(last.parts.some((part) => part.type === "text" && part.text === "second")).toBe(true)

    const inputs = yield* llm.inputs
    expect(inputs).toHaveLength(2)
    const messages = inputs.at(-1)?.messages
    if (!Array.isArray(messages)) throw new Error("expected LLM messages")
    expect(messages.at(-1)).toEqual({ role: "user", content: "second" })
  }),
)

it.instance("assertNotBusy fails with BusyError when loop running", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const run = yield* SessionRunState.Service
    const sessions = yield* Session.Service
    yield* llm.hang

    const chat = yield* sessions.create({})
    yield* user(chat.id, "hi")

    const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)

    const exit = yield* run.assertNotBusy(chat.id).pipe(Effect.exit)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(Cause.squash(exit.cause)).toBeInstanceOf(Session.BusyError)
      expect(Cause.squash(exit.cause)).toMatchObject({ _tag: "SessionBusyError", sessionID: chat.id })
    }

    yield* prompt.cancel(chat.id)
    yield* Fiber.await(fiber)
  }),
)

noLLMServer.instance("assertNotBusy succeeds when idle", () =>
  Effect.gen(function* () {
    const run = yield* SessionRunState.Service
    const sessions = yield* Session.Service

    const chat = yield* sessions.create({})
    const exit = yield* run.assertNotBusy(chat.id).pipe(Effect.exit)
    expect(Exit.isSuccess(exit)).toBe(true)
  }),
)

// Shell semantics

it.instance("shell rejects with BusyError when loop running", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const chat = yield* sessions.create({ title: "Pinned" })
    yield* llm.hang
    yield* user(chat.id, "hi")

    const fiber = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
    yield* llm.wait(1)
    yield* waitForBusy(chat.id)

    const exit = yield* prompt.shell({ sessionID: chat.id, agent: "build", command: "echo hi" }).pipe(Effect.exit)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) {
      expect(Cause.squash(exit.cause)).toBeInstanceOf(Session.BusyError)
      expect(Cause.squash(exit.cause)).toMatchObject({ _tag: "SessionBusyError", sessionID: chat.id })
    }

    yield* prompt.cancel(chat.id)
    yield* Fiber.await(fiber)
  }),
)

unixNoLLMServer(
  "shell captures stdout and stderr in completed tool output",
  () =>
    Effect.gen(function* () {
      const { prompt, run, chat } = yield* boot()
      const result = yield* prompt.shell({
        sessionID: chat.id,
        agent: "build",
        command: "printf out && printf err >&2",
      })

      expect(result.info.role).toBe("assistant")
      const tool = completedTool(result.parts)
      if (!tool) return

      expect(tool.state.output).toContain("out")
      expect(tool.state.output).toContain("err")
      expect(tool.state.metadata.output).toContain("out")
      expect(tool.state.metadata.output).toContain("err")
      yield* run.assertNotBusy(chat.id)
    }),
  { config: cfg },
)

unixNoLLMServer(
  "shell completes a fast command on the preferred shell",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const { prompt, run, chat } = yield* boot()
      const result = yield* prompt.shell({
        sessionID: chat.id,
        agent: "build",
        command: "pwd",
      })

      expect(result.info.role).toBe("assistant")
      const tool = completedTool(result.parts)
      if (!tool) return

      expect(tool.state.input.command).toBe("pwd")
      expect(tool.state.output).toContain(dir)
      expect(tool.state.metadata.output).toContain(dir)
      yield* run.assertNotBusy(chat.id)
    }),
  { config: cfg },
)

unixNoLLMServer(
  "shell uses configured shell over env shell",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        if (!(yield* hasBash)) return

        const { prompt, chat } = yield* boot()
        const result = yield* prompt.shell({
          sessionID: chat.id,
          agent: "build",
          command: "[[ 1 -eq 1 ]] && printf configured",
        })

        const tool = completedTool(result.parts)
        if (!tool) return
        expect(tool.state.output).toContain("configured")
      }),
    ),
  { config: { ...cfg, shell: "bash" } },
  30_000,
)

unixNoLLMServer(
  "shell commands can change directory after startup",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { directory: dir } = yield* TestInstance
        const { prompt, run, chat } = yield* boot()
        const parent = path.dirname(dir)
        const result = yield* prompt.shell({
          sessionID: chat.id,
          agent: "build",
          command: "cd .. && pwd",
        })

        expect(result.info.role).toBe("assistant")
        const tool = completedTool(result.parts)
        if (!tool) return

        expect(tool.state.output).toContain(parent)
        expect(tool.state.metadata.output).toContain(parent)
        yield* run.assertNotBusy(chat.id)
      }),
    ),
  { config: cfg },
)

unixNoLLMServer(
  "shell lists files from the project directory",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const { prompt, run, chat } = yield* boot()
      yield* writeText(path.join(dir, "README.md"), "# e2e\n")

      const result = yield* prompt.shell({
        sessionID: chat.id,
        agent: "build",
        command: "command ls",
      })

      expect(result.info.role).toBe("assistant")
      const tool = completedTool(result.parts)
      if (!tool) return

      expect(tool.state.input.command).toBe("command ls")
      expect(tool.state.output).toContain("README.md")
      expect(tool.state.metadata.output).toContain("README.md")
      yield* run.assertNotBusy(chat.id)
    }),
  { config: cfg },
)

unixNoLLMServer(
  "shell captures stderr from a failing command",
  () =>
    Effect.gen(function* () {
      const { prompt, run, chat } = yield* boot()
      const result = yield* prompt.shell({
        sessionID: chat.id,
        agent: "build",
        command: "command -v __nonexistent_cmd_e2e__ || echo 'not found' >&2; exit 1",
      })

      expect(result.info.role).toBe("assistant")
      const tool = completedTool(result.parts)
      if (!tool) return

      expect(tool.state.output).toContain("not found")
      expect(tool.state.metadata.output).toContain("not found")
      yield* run.assertNotBusy(chat.id)
    }),
  { config: cfg },
)

unixNoLLMServer(
  "shell updates running metadata before process exit",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { prompt, chat } = yield* boot()

        const fiber = yield* prompt
          .shell({ sessionID: chat.id, agent: "build", command: "printf first && sleep 0.2 && printf second" })
          .pipe(Effect.forkChild)

        yield* pollWithTimeout(
          Effect.gen(function* () {
            const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
            const taskMsg = msgs.find((item) => item.info.role === "assistant")
            const tool = taskMsg ? toolPart(taskMsg.parts) : undefined
            if (tool?.state.status === "running" && tool.state.metadata?.output.includes("first")) return true
          }),
          "timed out waiting for running shell metadata",
        )

        const exit = yield* Fiber.await(fiber)
        expect(Exit.isSuccess(exit)).toBe(true)
      }),
    ),
  { config: cfg },
  30_000,
)

it.instance(
  "loop waits while shell runs and starts after shell exits",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.text("after-shell")

      const sh = yield* prompt
        .shell({ sessionID: chat.id, agent: "build", command: "sleep 0.2" })
        .pipe(Effect.forkChild)
      yield* waitForBusy(chat.id)

      const loop = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.sleep(50)

      expect(yield* llm.calls).toBe(0)

      yield* Fiber.await(sh)
      const exit = yield* Fiber.await(loop)

      expect(Exit.isSuccess(exit)).toBe(true)
      if (Exit.isSuccess(exit)) {
        expect(exit.value.info.role).toBe("assistant")
        expect(exit.value.parts.some((part) => part.type === "text" && part.text === "after-shell")).toBe(true)
      }
      expect(yield* llm.calls).toBe(1)
    }),
  { git: true },
  10_000,
)

it.instance(
  "shell completion resumes queued loop callers",
  () =>
    Effect.gen(function* () {
      const { llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Pinned",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })
      yield* llm.text("done")

      const sh = yield* prompt
        .shell({ sessionID: chat.id, agent: "build", command: "sleep 0.2" })
        .pipe(Effect.forkChild)
      yield* waitForBusy(chat.id)

      const a = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      const b = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.sleep(50)

      expect(yield* llm.calls).toBe(0)

      yield* Fiber.await(sh)
      const [ea, eb] = yield* Effect.all([Fiber.await(a), Fiber.await(b)])

      expect(Exit.isSuccess(ea)).toBe(true)
      expect(Exit.isSuccess(eb)).toBe(true)
      if (Exit.isSuccess(ea) && Exit.isSuccess(eb)) {
        expect(ea.value.info.id).toBe(eb.value.info.id)
        expect(ea.value.info.role).toBe("assistant")
      }
      expect(yield* llm.calls).toBe(1)
    }),
  { git: true },
  10_000,
)

unix(
  "command ! expansion uses configured shell over env shell",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        if (!(yield* hasBash)) return
        const { llm } = yield* useServerConfig((url) => ({
          ...providerCfg(url),
          shell: "bash",
          command: {
            probe: {
              template: "Probe: !`[[ 1 -eq 1 ]] && printf configured`",
            },
          },
        }))

        const { prompt, chat } = yield* boot()
        yield* llm.text("done")

        const result = yield* prompt.command({
          sessionID: chat.id,
          command: "probe",
          arguments: "",
        })

        expect(result.info.role).toBe("assistant")
        const inputs = yield* llm.inputs
        expect(JSON.stringify(inputs.at(-1)?.messages)).toContain("configured")
      }),
    ),
  30_000,
)

unixNoLLMServer(
  "cancel interrupts shell and resolves cleanly",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { prompt, run, chat } = yield* boot()
        const { directory: dir } = yield* TestInstance
        const afs = yield* FSUtil.Service
        const ready = path.join(dir, ".shell-ready")

        const sh = yield* prompt
          .shell({ sessionID: chat.id, agent: "build", command: ": > '.shell-ready'; sleep 30" })
          .pipe(Effect.forkChild)
        yield* pollWithTimeout(
          afs.existsSafe(ready).pipe(Effect.map((exists) => (exists ? (true as const) : undefined))),
          "shell never created readiness marker",
        )

        yield* prompt.cancel(chat.id)

        const status = yield* SessionStatus.Service
        expect((yield* status.get(chat.id)).type).toBe("idle")
        const busy = yield* run.assertNotBusy(chat.id).pipe(Effect.exit)
        expect(Exit.isSuccess(busy)).toBe(true)

        const exit = yield* Fiber.await(sh)
        expect(Exit.isSuccess(exit)).toBe(true)
        if (Exit.isSuccess(exit)) {
          expect(exit.value.info.role).toBe("assistant")
          const tool = completedTool(exit.value.parts)
          if (tool) {
            expect(tool.state.output).toContain("User aborted the command")
          }
        }
      }),
    ),
  { git: true, config: cfg },
  30_000,
)

unixNoLLMServer(
  "cancel persists aborted shell result when shell ignores TERM",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { prompt, chat } = yield* boot()
        const { directory: dir } = yield* TestInstance
        const afs = yield* FSUtil.Service
        const ready = path.join(dir, ".trap-ready")

        const sh = yield* prompt
          .shell({
            sessionID: chat.id,
            agent: "build",
            // Touch marker AFTER trap installs so the test waits for the actual
            // ignore-TERM state before cancelling; otherwise SIGTERM can arrive
            // before `trap` runs and the escalation path is never exercised.
            command: `trap '' TERM; touch "${ready}"; sleep 30`,
          })
          .pipe(Effect.forkChild)

        yield* Effect.gen(function* () {
          while (!(yield* afs.existsSafe(ready))) {
            yield* Effect.sleep(Duration.millis(10))
          }
        }).pipe(Effect.timeout(Duration.seconds(5)))

        yield* prompt.cancel(chat.id)

        const exit = yield* Fiber.await(sh)
        expect(Exit.isSuccess(exit)).toBe(true)
        if (Exit.isSuccess(exit)) {
          expect(exit.value.info.role).toBe("assistant")
          const tool = completedTool(exit.value.parts)
          if (tool) {
            expect(tool.state.output).toContain("User aborted the command")
          }
        }
      }),
    ),
  { git: true, config: cfg },
  30_000,
)

unix(
  "cancel finalizes interrupted bash tool output through normal truncation",
  () =>
    Effect.gen(function* () {
      const { dir, llm } = yield* useServerConfig(providerCfg)
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({
        title: "Interrupted bash truncation",
        permission: [{ permission: "*", pattern: "*", action: "allow" }],
      })

      yield* prompt.prompt({
        sessionID: chat.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "run bash" }],
      })

      yield* llm.tool("bash", {
        command:
          'i=0; while [ "$i" -lt 4000 ]; do printf "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx %05d\\n" "$i"; i=$((i + 1)); done; printf truncation-ready; sleep 30',
        timeout: 30_000,
        workdir: path.resolve(dir),
      })

      const run = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* llm.wait(1)
      yield* pollWithTimeout(
        Effect.gen(function* () {
          const msgs = yield* MessageV2.filterCompactedEffect(chat.id)
          const assistant = msgs.findLast((item) => item.info.role === "assistant")
          const tool = assistant ? toolPart(assistant.parts) : undefined
          if (tool?.state.status === "running" && tool.state.metadata?.output.includes("truncation-ready")) return true
        }),
        "timed out waiting for truncated shell output",
      )
      yield* prompt.cancel(chat.id)

      const exit = yield* Fiber.await(run)
      expect(Exit.isSuccess(exit)).toBe(true)
      if (Exit.isFailure(exit)) return

      const tool = completedTool(exit.value.parts)
      if (!tool) return

      expect(tool.state.metadata.truncated).toBe(true)
      expect(typeof tool.state.metadata.outputPath).toBe("string")
      expect(tool.state.output).toMatch(/\.\.\.output truncated\.\.\./)
      expect(tool.state.output).toMatch(/Full output saved to:\s+\S+/)
      expect(tool.state.output).not.toContain("Tool execution aborted")
    }),
  { git: true },
  30_000,
)

unixNoLLMServer(
  "cancel interrupts loop queued behind shell",
  () =>
    Effect.gen(function* () {
      const { prompt, chat } = yield* boot()

      const sh = yield* prompt.shell({ sessionID: chat.id, agent: "build", command: "sleep 30" }).pipe(Effect.forkChild)
      yield* waitForBusy(chat.id)

      const loop = yield* prompt.loop({ sessionID: chat.id }).pipe(Effect.forkChild)
      yield* Effect.sleep(50)

      yield* prompt.cancel(chat.id)

      const exit = yield* Fiber.await(loop)
      expect(Exit.isSuccess(exit)).toBe(true)
      if (Exit.isSuccess(exit)) {
        const tool = completedTool(exit.value.parts)
        expect(tool?.state.output).toContain("User aborted the command")
      }

      yield* Fiber.await(sh)
    }),
  { git: true, config: cfg },
  30_000,
)

unixNoLLMServer(
  "shell rejects when another shell is already running",
  () =>
    withSh(() =>
      Effect.gen(function* () {
        const { prompt, chat } = yield* boot()

        const a = yield* prompt
          .shell({ sessionID: chat.id, agent: "build", command: "sleep 30" })
          .pipe(Effect.forkChild)
        yield* waitForBusy(chat.id)

        const exit = yield* prompt.shell({ sessionID: chat.id, agent: "build", command: "echo hi" }).pipe(Effect.exit)
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
          expect(Cause.squash(exit.cause)).toBeInstanceOf(Session.BusyError)
        }

        yield* prompt.cancel(chat.id)
        yield* Fiber.await(a)
      }),
    ),
  { git: true, config: cfg },
  30_000,
)

// Abort signal propagation tests for inline tool execution

function hangUntilAborted(tool: { execute: (...args: any[]) => any }) {
  return Effect.gen(function* () {
    const ready = yield* Deferred.make<void>()
    const aborted = yield* Deferred.make<void>()
    const original = tool.execute
    tool.execute = (_args: any, ctx: any) => {
      ctx.abort.addEventListener("abort", () => succeedVoid(aborted), { once: true })
      if (ctx.abort.aborted) succeedVoid(aborted)
      succeedVoid(ready)
      return Effect.callback<never>(() => Effect.sync(() => succeedVoid(aborted)))
    }
    const restore = Effect.addFinalizer(() => Effect.sync(() => void (tool.execute = original)))
    return { ready, aborted, restore }
  })
}

noLLMServer.instance(
  "interrupt propagates abort signal to read tool via file part (text/plain)",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const registry = yield* ToolRegistry.Service
      const { read } = yield* registry.named()
      const { ready, restore } = yield* hangUntilAborted(read)
      yield* restore

      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Abort Test" })

      const testFile = path.join(dir, "test.txt")
      yield* writeText(testFile, "hello world")

      const fiber = yield* prompt
        .prompt({
          sessionID: chat.id,
          agent: "build",
          parts: [
            { type: "text", text: "read this" },
            { type: "file", url: `file://${testFile}`, filename: "test.txt", mime: "text/plain" },
          ],
        })
        .pipe(Effect.forkChild)

      yield* awaitWithTimeout(Deferred.await(ready), "timed out waiting for read tool to start", "10 seconds")
      yield* prompt.cancel(chat.id)
      yield* Fiber.interrupt(fiber)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
    }),
  { config: cfg },
  30_000,
)

noLLMServer.instance(
  "interrupt propagates abort signal to read tool via file part (directory)",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const registry = yield* ToolRegistry.Service
      const { read } = yield* registry.named()
      const { ready, restore } = yield* hangUntilAborted(read)
      yield* restore

      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const chat = yield* sessions.create({ title: "Abort Test" })

      const fiber = yield* prompt
        .prompt({
          sessionID: chat.id,
          agent: "build",
          parts: [
            { type: "text", text: "read this" },
            { type: "file", url: `file://${dir}`, filename: "dir", mime: "application/x-directory" },
          ],
        })
        .pipe(Effect.forkChild)

      yield* awaitWithTimeout(Deferred.await(ready), "timed out waiting for read tool to start", "10 seconds")
      yield* prompt.cancel(chat.id)
      yield* Fiber.interrupt(fiber)
      const exit = yield* Fiber.await(fiber)
      expect(Exit.isFailure(exit)).toBe(true)
    }),
  { config: cfg },
  30_000,
)

// Missing file handling

noLLMServer.instance(
  "does not fail the prompt when a file part is missing",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})

      const missing = path.join(dir, "does-not-exist.ts")
      const msg = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        noReply: true,
        parts: [
          { type: "text", text: "please review @does-not-exist.ts" },
          {
            type: "file",
            mime: "text/plain",
            url: `file://${missing}`,
            filename: "does-not-exist.ts",
          },
        ],
      })

      if (msg.info.role !== "user") throw new Error("expected user message")
      const hasFailure = msg.parts.some(
        (part) => part.type === "text" && part.synthetic && part.text.includes("Read tool failed to read"),
      )
      expect(hasFailure).toBe(true)

      yield* sessions.remove(session.id)
    }),
  { config: cfg },
)

noLLMServer.instance(
  "keeps stored part order stable when file resolution is async",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})

      const missing = path.join(dir, "still-missing.ts")
      const msg = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        noReply: true,
        parts: [
          {
            type: "file",
            mime: "text/plain",
            url: `file://${missing}`,
            filename: "still-missing.ts",
          },
          { type: "text", text: "after-file" },
        ],
      })

      if (msg.info.role !== "user") throw new Error("expected user message")

      const stored = yield* MessageV2.get({
        sessionID: session.id,
        messageID: msg.info.id,
      })
      const text = stored.parts.filter((part) => part.type === "text").map((part) => part.text)

      expect(text[0]?.startsWith("Called the Read tool with the following input:")).toBe(true)
      expect(text[1]?.includes("Read tool failed to read")).toBe(true)
      expect(text[2]).toBe("after-file")

      yield* sessions.remove(session.id)
    }),
  { config: cfg },
)

// Special characters in filenames

noLLMServer.instance(
  "handles filenames with # character",
  () =>
    Effect.gen(function* () {
      const { directory: dir } = yield* TestInstance
      yield* writeText(path.join(dir, "file#name.txt"), "special content\n")

      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const parts = yield* prompt.resolvePromptParts("Read @file#name.txt")
      const fileParts = parts.filter((part) => part.type === "file")

      expect(fileParts.length).toBe(1)
      expect(fileParts[0].filename).toBe("file#name.txt")
      expect(fileParts[0].url).toContain("%23")

      const decodedPath = fileURLToPath(fileParts[0].url)
      expect(decodedPath).toBe(path.join(dir, "file#name.txt"))

      const message = yield* prompt.prompt({
        sessionID: session.id,
        parts,
        noReply: true,
      })
      const stored = yield* MessageV2.get({ sessionID: session.id, messageID: message.info.id })
      const textParts = stored.parts.filter((part) => part.type === "text")
      const hasContent = textParts.some((part) => part.text.includes("special content"))
      expect(hasContent).toBe(true)

      yield* sessions.remove(session.id)
    }),
  { git: true, config: cfg },
)

// Regression: empty assistant turn loop

it.instance("does not loop empty assistant turns for a simple reply", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({ title: "Prompt regression" })

    yield* llm.text("packages/trapgaint/src/session/processor.ts")

    const result = yield* prompt.prompt({
      sessionID: session.id,
      agent: "build",
      parts: [{ type: "text", text: "Where is SessionProcessor?" }],
    })

    expect(result.info.role).toBe("assistant")
    expect(result.parts.some((part) => part.type === "text" && part.text.includes("processor.ts"))).toBe(true)

    const msgs = yield* sessions.messages({ sessionID: session.id })
    expect(msgs.filter((msg) => msg.info.role === "assistant")).toHaveLength(1)
    expect(yield* llm.calls).toBe(1)
  }),
)

it.instance("records aborted errors when prompt is cancelled mid-stream", () =>
  Effect.gen(function* () {
    const { llm } = yield* useServerConfig(providerCfg)
    const prompt = yield* SessionPrompt.Service
    const sessions = yield* Session.Service
    const session = yield* sessions.create({ title: "Prompt cancel regression" })

    yield* llm.hang

    const fiber = yield* prompt
      .prompt({
        sessionID: session.id,
        agent: "build",
        parts: [{ type: "text", text: "Cancel me" }],
      })
      .pipe(Effect.forkChild)

    yield* llm.wait(1)
    yield* waitForBusy(session.id)
    yield* prompt.cancel(session.id)

    const exit = yield* Fiber.await(fiber)
    expect(Exit.isSuccess(exit)).toBe(true)
    if (Exit.isSuccess(exit)) {
      expect(exit.value.info.role).toBe("assistant")
      if (exit.value.info.role === "assistant") {
        expect(exit.value.info.error?.name).toBe("MessageAbortedError")
      }
    }

    const msgs = yield* sessions.messages({ sessionID: session.id })
    const last = msgs.findLast((msg) => msg.info.role === "assistant")
    expect(last?.info.role).toBe("assistant")
    if (last?.info.role === "assistant") {
      expect(last.info.error?.name).toBe("MessageAbortedError")
    }
  }),
)

// Agent variant

noLLMServer.instance(
  "applies agent variant only when using agent model",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})

      const other = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        model: { providerID: ProviderV2.ID.make("trapgaint"), modelID: ModelV2.ID.make("kimi-k2.5-free") },
        noReply: true,
        parts: [{ type: "text", text: "hello" }],
      })
      if (other.info.role !== "user") throw new Error("expected user message")
      expect(other.info.model.variant).toBeUndefined()

      const match = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        noReply: true,
        parts: [{ type: "text", text: "hello again" }],
      })
      if (match.info.role !== "user") throw new Error("expected user message")
      expect(match.info.model).toEqual({
        providerID: ProviderV2.ID.make("test"),
        modelID: ModelV2.ID.make("test-model"),
        variant: "xhigh",
      })
      expect(match.info.model.variant).toBe("xhigh")

      const override = yield* prompt.prompt({
        sessionID: session.id,
        agent: "build",
        noReply: true,
        variant: "high",
        parts: [{ type: "text", text: "hello third" }],
      })
      if (override.info.role !== "user") throw new Error("expected user message")
      expect(override.info.model.variant).toBe("high")

      yield* sessions.remove(session.id)
    }),
  {
    config: {
      ...cfg,
      provider: {
        ...cfg.provider,
        test: {
          ...cfg.provider.test,
          models: {
            "test-model": {
              ...cfg.provider.test.models["test-model"],
              variants: { xhigh: {}, high: {} },
            },
          },
        },
      },
      agent: {
        build: {
          model: "test/test-model",
          variant: "xhigh",
        },
      },
    },
  },
)

// Agent / command resolution errors

noLLMServer.instance(
  "unknown agent throws typed error",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const exit = yield* prompt
        .prompt({
          sessionID: session.id,
          agent: "nonexistent-agent-xyz",
          noReply: true,
          parts: [{ type: "text", text: "hello" }],
        })
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        const err = Cause.squash(exit.cause)
        expect(err).not.toBeInstanceOf(TypeError)
        expect(NamedError.Unknown.isInstance(err)).toBe(true)
        if (NamedError.Unknown.isInstance(err)) {
          expect(err.data.message).toContain('Agent not found: "nonexistent-agent-xyz"')
        }
      }
    }),
  30_000,
)

noLLMServer.instance(
  "unknown agent error includes available agent names",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const exit = yield* prompt
        .prompt({
          sessionID: session.id,
          agent: "nonexistent-agent-xyz",
          noReply: true,
          parts: [{ type: "text", text: "hello" }],
        })
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        const err = Cause.squash(exit.cause)
        expect(NamedError.Unknown.isInstance(err)).toBe(true)
        if (NamedError.Unknown.isInstance(err)) {
          expect(err.data.message).toContain("build")
        }
      }
    }),
  30_000,
)

noLLMServer.instance(
  "unknown command throws typed error with available names",
  () =>
    Effect.gen(function* () {
      const prompt = yield* SessionPrompt.Service
      const sessions = yield* Session.Service
      const session = yield* sessions.create({})
      const exit = yield* prompt
        .command({
          sessionID: session.id,
          command: "nonexistent-command-xyz",
          arguments: "",
        })
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      if (Exit.isFailure(exit)) {
        const err = Cause.squash(exit.cause)
        expect(err).not.toBeInstanceOf(TypeError)
        expect(NamedError.Unknown.isInstance(err)).toBe(true)
        if (NamedError.Unknown.isInstance(err)) {
          expect(err.data.message).toContain('Command not found: "nonexistent-command-xyz"')
          expect(err.data.message).toContain("init")
        }
      }
    }),
  30_000,
)
