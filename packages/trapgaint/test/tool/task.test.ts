import { afterEach, describe, expect } from "bun:test"
import { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { Database } from "@trapgaint-ai/core/database/database"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { SessionProjector } from "@trapgaint-ai/core/session/projector"
import { Deferred, Effect, Exit, Fiber, Cause } from "effect"
import { Agent } from "../../src/agent/agent"
import { BackgroundJob } from "@/background/job"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Config } from "@/config/config"
import { CrossSpawnSpawner } from "@trapgaint-ai/core/cross-spawn-spawner"
import { Ripgrep } from "@trapgaint-ai/core/ripgrep"
import { Session } from "@/session/session"
import { Provider } from "@/provider/provider"
import type { SessionPrompt } from "../../src/session/prompt"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { SessionRunState } from "@/session/run-state"
import { SessionStatus } from "@/session/status"
import { Permission } from "@/permission"

import { TaskTool, type TaskPromptOps } from "../../src/tool/task"
import { Truncate } from "@/tool/truncate"
import { ToolRegistry } from "@/tool/registry"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { bootstrapReplacement, disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { ProviderV2 } from "@trapgaint-ai/core/provider"
import { ModelV2 } from "@trapgaint-ai/core/model"

afterEach(async () => {
  await disposeAllInstances()
})

const ref = {
  providerID: ProviderV2.ID.make("test"),
  modelID: ModelV2.ID.make("test-model"),
}

const layer = (flags: Partial<RuntimeFlags.Info> = {}) =>
  LayerNode.compile(
    LayerNode.group([
      Agent.node,
      BackgroundJob.node,
      EventV2Bridge.node,
      Config.node,
      CrossSpawnSpawner.node,
      Provider.node,
      Session.node,
      SessionProjector.node,
      SessionRunState.node,
      SessionStatus.node,
      Truncate.node,
      ToolRegistry.node,
      Database.node,
      RuntimeFlags.node,
      Ripgrep.node,
    ]),
    [[RuntimeFlags.node, RuntimeFlags.layer(flags)], bootstrapReplacement],
  )

const it = testEffect(layer())
const background = testEffect(layer({ experimentalBackgroundSubagents: true }))
const forks = testEffect(layer({ experimentalForkSubagents: true }))
// Fork ships on by default -- it is one more value for `subagent_type` on a tool that
// already exists, not a new surface -- so the interesting case is the operator turning
// it off, not turning it on. `forks` above is now redundant with the default and kept
// only to say out loud which behaviour each test is pinning.
const noForks = testEffect(layer({ experimentalForkSubagents: false }))
const noModels = testEffect(layer({ experimentalSubagentModel: false }))
const noSchema = testEffect(layer({ experimentalSubagentSchema: false }))

/**
 * Three providers, none of which the model database has ever heard of: the whole point of
 * a per-call model is that a provider the user declared in their own config fans out on
 * exactly the terms a built-in one gets. `alpha-cloud` and `beta-cloud` both offer
 * `shared`, so a bare model id can be genuinely ambiguous here.
 */
const PROVIDERS = {
  provider: {
    test: {
      name: "Test",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.test.invalid/v1",
      models: { "test-model": { name: "Test Model" } },
      options: { apiKey: "test-key" },
    },
    "alpha-cloud": {
      name: "Alpha Cloud",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.alpha.invalid/v1",
      models: {
        "alpha-only": { name: "Alpha Only", variants: { low: {}, high: {} } },
        shared: { name: "Shared" },
      },
      options: { apiKey: "alpha-key" },
    },
    "beta-cloud": {
      name: "Beta Cloud",
      npm: "@ai-sdk/openai-compatible",
      api: "https://api.beta.invalid/v1",
      models: { "beta-only": { name: "Beta Only" }, shared: { name: "Shared" } },
      options: { apiKey: "beta-key" },
    },
  },
}

function defer<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const seed = Effect.fn("TaskToolTest.seed")(function* (title = "Pinned") {
  const session = yield* Session.Service
  const chat = yield* session.create({ title })
  const user = yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "user",
    sessionID: chat.id,
    agent: "build",
    model: ref,
    time: { created: Date.now() },
  })
  const assistant: SessionV1.Assistant = {
    id: MessageID.ascending(),
    role: "assistant",
    parentID: user.id,
    sessionID: chat.id,
    mode: "build",
    agent: "build",
    cost: 0,
    path: { cwd: "/tmp", root: "/tmp" },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: ref.modelID,
    providerID: ref.providerID,
    variant: "xhigh",
    time: { created: Date.now() },
  }
  yield* session.updateMessage(assistant)
  return { chat, assistant }
})

function stubOps(opts?: { onPrompt?: (input: SessionPrompt.PromptInput) => void; text?: string }): TaskPromptOps {
  return {
    cancel: () => Effect.void,
    resolvePromptParts: (template) => Effect.succeed([{ type: "text" as const, text: template }]),
    prompt: (input) =>
      Effect.sync(() => {
        opts?.onPrompt?.(input)
        return reply(input, opts?.text ?? "done")
      }),
  }
}

function reply(input: SessionPrompt.PromptInput, text: string): SessionV1.WithParts {
  const id = MessageID.ascending()
  return {
    info: {
      id,
      role: "assistant",
      parentID: input.messageID ?? MessageID.ascending(),
      sessionID: input.sessionID,
      mode: input.agent ?? "general",
      agent: input.agent ?? "general",
      cost: 0,
      path: { cwd: "/tmp", root: "/tmp" },
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      modelID: input.model?.modelID ?? ref.modelID,
      providerID: input.model?.providerID ?? ref.providerID,
      time: { created: Date.now() },
      finish: "stop",
    },
    parts: [
      {
        id: PartID.ascending(),
        messageID: id,
        sessionID: input.sessionID,
        type: "text",
        text,
      },
    ],
  }
}

/**
 * Write one assistant turn into a session the way a real run would. `reply` only builds a
 * message; the things that read a transcript back -- a stopped task's last report, a
 * finished task's usage line -- need it actually recorded.
 */
const record = Effect.fnUntraced(function* (
  sessions: Session.Interface,
  sessionID: SessionID,
  text: string,
  tokens: SessionV1.Assistant["tokens"] = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
) {
  const id = MessageID.ascending()
  yield* sessions.updateMessage({
    id,
    role: "assistant",
    parentID: MessageID.ascending(),
    sessionID,
    mode: "general",
    agent: "general",
    cost: 0,
    path: { cwd: "/tmp", root: "/tmp" },
    tokens,
    modelID: ref.modelID,
    providerID: ref.providerID,
    time: { created: Date.now() },
    finish: "stop",
  } satisfies SessionV1.Assistant)
  yield* sessions.updatePart({ id: PartID.ascending(), messageID: id, sessionID, type: "text", text })
  return id
})

type LaunchParams = {
  description: string
  prompt: string
  subagent_type: string
  model?: string
  variant?: string
  schema?: Record<string, unknown>
}

/**
 * What `session/prompt.ts` actually produces for a `json_schema` turn: the validated
 * object on the assistant message and no text part at all, because the required
 * `StructuredOutput` call is what ends the turn. `empty` is the same turn with nothing
 * to show for it -- the shape a child takes when it never called the tool.
 */
function structuredReply(input: SessionPrompt.PromptInput, structured?: unknown): SessionV1.WithParts {
  const built = reply(input, "")
  return {
    info: { ...(built.info as SessionV1.Assistant), ...(structured === undefined ? {} : { structured }) },
    parts: [],
  }
}

/**
 * Seed a chat, init the tool, run one call, and hand back both the exit and the prompt
 * input the subagent was launched with — every model-override assertion is about one of
 * those two, and the failure cases care that no child session was left behind.
 */
const launch = Effect.fnUntraced(function* (params: LaunchParams, opts?: { structured?: unknown; empty?: boolean }) {
  const sessions = yield* Session.Service
  const { chat, assistant } = yield* seed()
  const tool = yield* TaskTool
  const def = yield* tool.init()
  let seen: SessionPrompt.PromptInput | undefined
  const promptOps: TaskPromptOps = {
    cancel: () => Effect.void,
    resolvePromptParts: (template) => Effect.succeed([{ type: "text" as const, text: template }]),
    prompt: (input) =>
      Effect.sync(() => {
        seen = input
        if (opts?.structured !== undefined) return structuredReply(input, opts.structured)
        if (opts?.empty) return structuredReply(input)
        return reply(input, "done")
      }),
  }

  const exit = yield* def
    .execute(params, {
      sessionID: chat.id,
      messageID: assistant.id,
      agent: "build",
      abort: new AbortController().signal,
      extra: { promptOps },
      messages: [],
      metadata: () => Effect.void,
      ask: () => Effect.void,
    })
    .pipe(Effect.exit)

  return { def, exit, seen, children: yield* sessions.children(chat.id) }
})

function message(exit: Exit.Exit<unknown, unknown>) {
  if (Exit.isSuccess(exit)) return ""
  const error = Cause.squash(exit.cause)
  return error instanceof Error ? error.message : String(error)
}

/** `toEqual` on a prompt input's model wants the branded ids, not two plain strings. */
function modelRef(providerID: string, modelID: string) {
  return { providerID: ProviderV2.ID.make(providerID), modelID: ModelV2.ID.make(modelID) }
}

/** What the subagent actually said, out of the envelope `renderOutput` wraps it in. */
function taskResult(output: string) {
  return output.match(/<task_result>\n([\s\S]*?)\n<\/task_result>/)?.[1] ?? output
}

describe("tool.task", () => {
  it.instance(
    "description sorts subagents by name and is stable across calls",
    () =>
      Effect.gen(function* () {
        const agent = yield* Agent.Service
        const build = yield* agent.get("build")
        const registry = yield* ToolRegistry.Service
        const get = Effect.fnUntraced(function* () {
          const tools = yield* registry.tools({ ...ref, agent: build })
          return tools.find((tool) => tool.id === TaskTool.id)?.description ?? ""
        })
        const first = yield* get()
        const second = yield* get()

        expect(first).toBe(second)

        const alpha = first.indexOf("- alpha: Alpha agent")
        const explore = first.indexOf("- explore:")
        const general = first.indexOf("- general:")
        const zebra = first.indexOf("- zebra: Zebra agent")

        expect(alpha).toBeGreaterThan(-1)
        expect(explore).toBeGreaterThan(alpha)
        expect(general).toBeGreaterThan(explore)
        expect(zebra).toBeGreaterThan(general)
      }),
    {
      config: {
        agent: {
          zebra: {
            description: "Zebra agent",
            mode: "subagent",
          },
          alpha: {
            description: "Alpha agent",
            mode: "subagent",
          },
        },
      },
    },
  )

  it.instance(
    "description hides denied subagents for the caller",
    () =>
      Effect.gen(function* () {
        const agent = yield* Agent.Service
        const build = yield* agent.get("build")
        const registry = yield* ToolRegistry.Service
        const description =
          (yield* registry.tools({ ...ref, agent: build })).find((tool) => tool.id === TaskTool.id)?.description ?? ""

        expect(description).toContain("- alpha: Alpha agent")
        expect(description).not.toContain("- zebra: Zebra agent")
      }),
    {
      config: {
        permission: {
          task: {
            "*": "allow",
            zebra: "deny",
          },
        },
        agent: {
          zebra: {
            description: "Zebra agent",
            mode: "subagent",
          },
          alpha: {
            description: "Alpha agent",
            mode: "subagent",
          },
        },
      },
    },
  )

  it.instance("execute resumes an existing task session from task_id", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const child = yield* sessions.create({ parentID: chat.id, title: "Existing child" })
      const tool = yield* TaskTool
      const def = yield* tool.init()
      let seen: SessionPrompt.PromptInput | undefined
      const promptOps = stubOps({ text: "resumed", onPrompt: (input) => (seen = input) })

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          task_id: child.id,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: { promptOps },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      const kids = yield* sessions.children(chat.id)
      expect(kids).toHaveLength(1)
      expect(kids[0]?.id).toBe(child.id)
      expect(result.metadata.sessionId).toBe(child.id)
      expect(result.output).toContain(`<task id="${child.id}" state="completed">`)
      expect(seen?.sessionID).toBe(child.id)
      expect(seen?.variant).toBe("xhigh")
    }),
  )

  noForks.instance("rejects a fork when the operator has turned forks off", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()

      const exit = yield* def
        .execute(
          {
            description: "keep digging",
            prompt: "carry on from here",
            subagent_type: "fork",
          },
          {
            sessionID: chat.id,
            messageID: assistant.id,
            agent: "build",
            abort: new AbortController().signal,
            extra: { promptOps: stubOps() },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.void,
          },
        )
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      expect(yield* sessions.children(chat.id)).toHaveLength(0)
    }),
  )

  forks.instance("a fork inherits the caller's agent, transcript, and variant", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const asks: unknown[] = []
      let seen: SessionPrompt.PromptInput | undefined
      const promptOps = stubOps({ text: "forked", onPrompt: (input) => (seen = input) })

      const result = yield* def.execute(
        {
          description: "keep digging",
          prompt: "carry on from here",
          subagent_type: "fork",
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: { promptOps },
          messages: [],
          metadata: () => Effect.void,
          ask: (input) =>
            Effect.sync(() => {
              asks.push(input)
            }),
        },
      )

      const child = yield* sessions.get(result.metadata.sessionId)
      expect(child.parentID).toBe(chat.id)
      expect(child.agent).toBe("build")
      expect(child.title).toBe("keep digging (fork)")
      expect(result.metadata.fork).toBe(true)
      expect(seen?.agent).toBe("build")
      // The fork continues the caller's turn, so it keeps the caller's variant.
      expect(seen?.variant).toBe("xhigh")
      expect(asks).toHaveLength(1)
      expect((asks[0] as { patterns: string[] }).patterns).toEqual(["fork"])

      // Everything the caller knew, and nothing of the turn that launched the fork.
      const copied = yield* sessions.messages({ sessionID: child.id })
      expect(copied.map((msg) => msg.info.role)).toEqual(["user"])
      expect(copied.every((msg) => msg.info.sessionID === child.id)).toBe(true)
    }),
  )

  forks.instance("a fork is bounded by the same depth limit as any subagent", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const child = yield* sessions.create({ parentID: chat.id, title: "child" })
      const nestedAssistant = yield* sessions.updateMessage({
        ...assistant,
        id: MessageID.ascending(),
        parentID: MessageID.ascending(),
        sessionID: child.id,
      })
      const tool = yield* TaskTool
      const def = yield* tool.init()

      const exit = yield* def
        .execute(
          {
            description: "keep digging",
            prompt: "carry on from here",
            subagent_type: "fork",
          },
          {
            sessionID: child.id,
            messageID: nestedAssistant.id,
            agent: "general",
            abort: new AbortController().signal,
            extra: { promptOps: stubOps() },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.void,
          },
        )
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      expect(yield* sessions.children(child.id)).toHaveLength(0)
    }),
  )

  forks.instance(
    "a configured agent named fork keeps its own behaviour",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const { chat, assistant } = yield* seed()
        const tool = yield* TaskTool
        const def = yield* tool.init()

        const result = yield* def.execute(
          {
            description: "keep digging",
            prompt: "carry on from here",
            subagent_type: "fork",
          },
          {
            sessionID: chat.id,
            messageID: assistant.id,
            agent: "build",
            abort: new AbortController().signal,
            extra: { promptOps: stubOps() },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.void,
          },
        )

        const child = yield* sessions.get(result.metadata.sessionId)
        expect(child.title).toBe("keep digging (@fork subagent)")
        expect(result.metadata.fork).toBeUndefined()
        expect(yield* sessions.messages({ sessionID: child.id })).toHaveLength(0)
      }),
    {
      config: {
        agent: {
          fork: {
            description: "Not the experiment",
            mode: "subagent",
          },
        },
      },
    },
  )

  forks.instance("fork is offered as an agent type once enabled", () =>
    Effect.gen(function* () {
      const agent = yield* Agent.Service
      const build = yield* agent.get("build")
      const registry = yield* ToolRegistry.Service
      const description =
        (yield* registry.tools({ ...ref, agent: build })).find((tool) => tool.id === TaskTool.id)?.description ?? ""

      expect(description).toContain("- fork: A copy of you")
      expect(description).toContain(`subagent_type="fork"`)
    }),
  )

  it.instance("fork is offered by default", () =>
    Effect.gen(function* () {
      const agent = yield* Agent.Service
      const build = yield* agent.get("build")
      const registry = yield* ToolRegistry.Service
      const description =
        (yield* registry.tools({ ...ref, agent: build })).find((tool) => tool.id === TaskTool.id)?.description ?? ""

      expect(description).toContain("- fork: A copy of you")
      expect(description).toContain(`subagent_type="fork"`)
    }),
  )

  noForks.instance("fork is not offered once the operator turns it off", () =>
    Effect.gen(function* () {
      const agent = yield* Agent.Service
      const build = yield* agent.get("build")
      const registry = yield* ToolRegistry.Service
      const description =
        (yield* registry.tools({ ...ref, agent: build })).find((tool) => tool.id === TaskTool.id)?.description ?? ""

      expect(description).not.toContain("- fork:")
      expect(description).not.toContain(`subagent_type="fork"`)
    }),
  )

  it.instance("execute asks by default and skips checks when bypassed", () =>
    Effect.gen(function* () {
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const calls: unknown[] = []
      const promptOps = stubOps()

      const exec = (extra?: Record<string, any>) =>
        def.execute(
          {
            description: "inspect bug",
            prompt: "look into the cache key path",
            subagent_type: "general",
          },
          {
            sessionID: chat.id,
            messageID: assistant.id,
            agent: "build",
            abort: new AbortController().signal,
            extra: { promptOps, ...extra },
            messages: [],
            metadata: () => Effect.void,
            ask: (input) =>
              Effect.sync(() => {
                calls.push(input)
              }),
          },
        )

      yield* exec()
      yield* exec({ bypassAgentCheck: true })

      expect(calls).toHaveLength(1)
      expect(calls[0]).toEqual({
        permission: "task",
        patterns: ["general"],
        always: ["*"],
        metadata: {
          description: "inspect bug",
          subagent_type: "general",
        },
      })
    }),
  )

  it.instance("execute cancels child session when abort signal fires", () =>
    Effect.gen(function* () {
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const ready = defer<SessionPrompt.PromptInput>()
      const cancelled = defer<SessionID>()
      const abort = new AbortController()
      const promptOps: TaskPromptOps = {
        cancel: (sessionID) =>
          Effect.sync(() => {
            cancelled.resolve(sessionID)
          }),
        resolvePromptParts: (template) => Effect.succeed([{ type: "text" as const, text: template }]),
        prompt: (input) =>
          Effect.promise(() => {
            ready.resolve(input)
            return cancelled.promise
          }).pipe(Effect.as(reply(input, "cancelled"))),
      }

      const fiber = yield* def
        .execute(
          {
            description: "inspect bug",
            prompt: "look into the cache key path",
            subagent_type: "general",
          },
          {
            sessionID: chat.id,
            messageID: assistant.id,
            agent: "build",
            abort: abort.signal,
            extra: { promptOps },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.void,
          },
        )
        .pipe(Effect.forkChild)

      const input = yield* Effect.promise(() => ready.promise)
      abort.abort()
      expect(yield* Effect.promise(() => cancelled.promise)).toBe(input.sessionID)

      const exit = yield* Fiber.await(fiber)
      expect(Exit.isSuccess(exit)).toBe(true)
    }),
  )

  it.instance("execute creates a child when task_id does not exist", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()
      let seen: SessionPrompt.PromptInput | undefined
      const promptOps = stubOps({ text: "created", onPrompt: (input) => (seen = input) })

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          task_id: "ses_missing",
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: { promptOps },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      const kids = yield* sessions.children(chat.id)
      expect(kids).toHaveLength(1)
      expect(kids[0]?.id).toBe(result.metadata.sessionId)
      expect(result.metadata.sessionId).not.toBe("ses_missing")
      expect(result.output).toContain(`<task id="${result.metadata.sessionId}" state="completed">`)
      expect(seen?.sessionID).toBe(result.metadata.sessionId)
    }),
  )

  it.instance("prevents subagents from launching subagents by default", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const child = yield* sessions.create({ parentID: chat.id, title: "child" })
      const nestedAssistant = yield* sessions.updateMessage({
        ...assistant,
        id: MessageID.ascending(),
        parentID: MessageID.ascending(),
        sessionID: child.id,
      })
      const tool = yield* TaskTool
      const def = yield* tool.init()
      let asked = false

      const exit = yield* def
        .execute(
          {
            description: "inspect bug",
            prompt: "look into the cache key path",
            subagent_type: "general",
          },
          {
            sessionID: child.id,
            messageID: nestedAssistant.id,
            agent: "general",
            abort: new AbortController().signal,
            extra: { promptOps: stubOps() },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.sync(() => (asked = true)),
          },
        )
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
      expect(asked).toBe(false)
      expect(yield* sessions.children(child.id)).toHaveLength(0)
    }),
  )

  it.instance(
    "allows nested subagents up to the configured depth",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const { chat, assistant } = yield* seed()
        const child = yield* sessions.create({ parentID: chat.id, title: "child" })
        const nestedAssistant = yield* sessions.updateMessage({
          ...assistant,
          id: MessageID.ascending(),
          parentID: MessageID.ascending(),
          sessionID: child.id,
        })
        const tool = yield* TaskTool
        const def = yield* tool.init()

        const result = yield* def.execute(
          {
            description: "inspect bug",
            prompt: "look into the cache key path",
            subagent_type: "general",
          },
          {
            sessionID: child.id,
            messageID: nestedAssistant.id,
            agent: "general",
            abort: new AbortController().signal,
            extra: { promptOps: stubOps() },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.void,
          },
        )

        expect((yield* sessions.get(result.metadata.sessionId)).parentID).toBe(child.id)
      }),
    { config: { subagent_depth: 2 } },
  )

  it.instance(
    "execute shapes child permissions for task, todowrite, and primary tools",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const { chat, assistant } = yield* seed()
        const tool = yield* TaskTool
        const def = yield* tool.init()
        let seen: SessionPrompt.PromptInput | undefined
        const promptOps = stubOps({ onPrompt: (input) => (seen = input) })

        const result = yield* def.execute(
          {
            description: "inspect bug",
            prompt: "look into the cache key path",
            subagent_type: "reviewer",
          },
          {
            sessionID: chat.id,
            messageID: assistant.id,
            agent: "build",
            abort: new AbortController().signal,
            extra: { promptOps },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.void,
          },
        )

        const child = yield* sessions.get(result.metadata.sessionId)
        expect(child.parentID).toBe(chat.id)
        expect(child.agent).toBe("reviewer")
        // Weakest-first, because `Permission.evaluate` resolves with `findLast`: the
        // blanket denies, then the subagent's own `task` rule re-asserted on top of
        // them, then the primary-tool denies as a ceiling. `task` appears twice by
        // design -- see the note in `agent/subagent-permissions.ts` on why a narrow
        // grant like `task: { explore: "allow" }` needs the deny left underneath it.
        expect(child.permission).toEqual([
          {
            permission: "todowrite",
            pattern: "*",
            action: "deny",
          },
          {
            permission: "task",
            pattern: "*",
            action: "deny",
          },
          {
            permission: "task",
            pattern: "*",
            action: "allow",
          },
          {
            permission: "bash",
            pattern: "*",
            action: "deny",
          },
          {
            permission: "read",
            pattern: "*",
            action: "deny",
          },
        ])
        // What the ordering has to add up to: the reviewer's own grant wins, so the
        // pair above is a working grant rather than a subagent that cannot nest.
        expect(Permission.evaluate("task", "general", child.permission ?? []).action).toBe("allow")
        expect(seen?.tools).toBeUndefined()
      }),
    {
      config: {
        agent: {
          reviewer: {
            mode: "subagent",
            permission: {
              task: "allow",
            },
          },
        },
        experimental: {
          primary_tools: ["bash", "read"],
        },
      },
    },
  )

  it.instance("rejects background execution when the experiment is disabled", () =>
    Effect.gen(function* () {
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()

      const exit = yield* def
        .execute(
          {
            description: "inspect bug",
            prompt: "look into the cache key path",
            subagent_type: "general",
            background: true,
          },
          {
            sessionID: chat.id,
            messageID: assistant.id,
            agent: "build",
            abort: new AbortController().signal,
            extra: { promptOps: stubOps() },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.void,
          },
        )
        .pipe(Effect.exit)

      expect(Exit.isFailure(exit)).toBe(true)
    }),
  )

  it.instance("promotes a running foreground task without restarting it", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const ready = yield* Deferred.make<void>()
      const done = yield* Deferred.make<void>()
      const injected = yield* Deferred.make<SessionPrompt.PromptInput>()
      let runs = 0
      const promptOps: TaskPromptOps = {
        cancel: () => Effect.void,
        resolvePromptParts: (template) => Effect.succeed([{ type: "text" as const, text: template }]),
        prompt: (input) => {
          if (input.sessionID === chat.id) {
            return Deferred.succeed(injected, input).pipe(Effect.as(reply(input, "injected")))
          }
          return Effect.gen(function* () {
            runs += 1
            yield* Deferred.succeed(ready, undefined)
            yield* Deferred.await(done)
            return reply(input, "background done")
          })
        },
      }

      const fiber = yield* def
        .execute(
          {
            description: "inspect bug",
            prompt: "look into the cache key path",
            subagent_type: "general",
          },
          {
            sessionID: chat.id,
            messageID: assistant.id,
            agent: "build",
            abort: new AbortController().signal,
            extra: { promptOps },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.void,
          },
        )
        .pipe(Effect.forkChild)

      yield* Deferred.await(ready)
      const job = (yield* jobs.list())[0]
      expect(job).toBeDefined()
      if (!job) throw new Error("task job not found")
      expect(job.metadata?.parentSessionId).toBe(chat.id)
      yield* jobs.promote(job.id)

      const result = yield* Fiber.join(fiber)
      expect(result.metadata.background).toBe(true)
      expect(result.output).toContain(`state="running"`)
      expect((yield* jobs.get(result.metadata.sessionId))?.status).toBe("running")
      expect(runs).toBe(1)

      yield* Deferred.succeed(done, undefined)
      expect((yield* jobs.wait({ id: result.metadata.sessionId })).info?.output).toBe("background done")
      expect((yield* Deferred.await(injected)).parts[0]?.type).toBe("text")
      expect(runs).toBe(1)
    }),
  )

  background.instance("execute launches background tasks without waiting for completion", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: {
            promptOps: {
              ...stubOps(),
              prompt: () => Effect.never,
            } satisfies TaskPromptOps,
          },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      const job = yield* jobs.get(result.metadata.sessionId)
      expect(result.metadata.background).toBe(true)
      expect(result.output).toContain(`state="running"`)
      expect(job?.status).toBe("running")
    }),
  )

  background.instance("background task completion waits for running updates", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const first = defer<void>()
      const second = defer<void>()
      const updated = defer<SessionPrompt.PromptInput>()
      const injected = defer<SessionPrompt.PromptInput>()
      let prompts = 0
      const promptOps: TaskPromptOps = {
        ...stubOps(),
        prompt: (input) => {
          if (input.sessionID === chat.id) {
            injected.resolve(input)
            return Effect.succeed(reply(input, "done"))
          }
          prompts++
          if (prompts === 1) return Effect.promise(() => first.promise).pipe(Effect.as(reply(input, "first done")))
          updated.resolve(input)
          return Effect.promise(() => second.promise).pipe(Effect.as(reply(input, "second done")))
        },
      }
      const context = {
        sessionID: chat.id,
        messageID: assistant.id,
        agent: "build",
        abort: new AbortController().signal,
        extra: { promptOps },
        messages: [],
        metadata: () => Effect.void,
        ask: () => Effect.void,
      }

      const started = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        },
        context,
      )
      const result = yield* def.execute(
        {
          description: "add investigation scope",
          prompt: "also inspect cancellation",
          subagent_type: "general",
          task_id: started.metadata.sessionId,
        },
        context,
      )

      expect(result.metadata.sessionId).toBe(started.metadata.sessionId)
      expect(result.metadata.background).toBe(true)
      expect(result.output).toContain("Background task updated")
      first.resolve()
      expect((yield* jobs.get(started.metadata.sessionId))?.status).toBe("running")
      expect((yield* Effect.promise(() => updated.promise)).parts).toEqual([
        { type: "text", text: "also inspect cancellation" },
      ])

      second.resolve()
      const waited = yield* jobs.wait({ id: started.metadata.sessionId, timeout: 1_000 })
      expect(waited.info?.status).toBe("completed")
      expect(waited.info?.output).toBe("second done")
      const notification = yield* Effect.promise(() => injected.promise)
      expect(notification.variant).toBe("xhigh")
      expect(notification.parts[0]?.type).toBe("text")
      if (notification.parts[0]?.type === "text") expect(notification.parts[0].text).toContain("second done")
    }),
  )

  background.instance("background tasks complete through the background job service", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: { promptOps: stubOps({ text: "background done" }) },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      const waited = yield* jobs.wait({ id: result.metadata.sessionId, timeout: 1_000 })
      expect(waited.timedOut).toBe(false)
      expect(waited.info?.status).toBe("completed")
      expect(waited.info?.output).toBe("background done")
    }),
  )

  background.instance("background task completion does not wait for the parent async prompt", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: {
            promptOps: {
              ...stubOps({ text: "background done" }),
              prompt: (input) =>
                input.sessionID === chat.id ? Effect.never : Effect.succeed(reply(input, "background done")),
            } satisfies TaskPromptOps,
          },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      const waited = yield* jobs.wait({ id: result.metadata.sessionId, timeout: 1_000 })
      expect(waited.timedOut).toBe(false)
      expect(waited.info?.status).toBe("completed")
    }),
  )

  background.instance("removing the parent session cancels running background tasks", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: {
            promptOps: {
              ...stubOps(),
              prompt: () => Effect.never,
            } satisfies TaskPromptOps,
          },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      yield* sessions.remove(chat.id)
      const waited = yield* jobs.wait({ id: result.metadata.sessionId, timeout: 1_000 })
      expect(waited.timedOut).toBe(false)
      expect(waited.info?.status).toBe("cancelled")
    }),
  )

  background.instance("removing the child task session cancels its running background task", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: {
            promptOps: {
              ...stubOps(),
              prompt: () => Effect.never,
            } satisfies TaskPromptOps,
          },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      yield* sessions.remove(result.metadata.sessionId)
      const waited = yield* jobs.wait({ id: result.metadata.sessionId, timeout: 1_000 })
      expect(waited.timedOut).toBe(false)
      expect(waited.info?.status).toBe("cancelled")
    }),
  )

  background.instance("cancelling the parent run cancels running background tasks", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const runState = yield* SessionRunState.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: {
            promptOps: {
              ...stubOps(),
              prompt: () => Effect.never,
            } satisfies TaskPromptOps,
          },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      yield* runState.cancel(chat.id)
      const waited = yield* jobs.wait({ id: result.metadata.sessionId, timeout: 1_000 })
      expect(waited.timedOut).toBe(false)
      expect(waited.info?.status).toBe("cancelled")
    }),
  )

  background.instance("stopping a background task notifies the parent with its partial report", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const injected = defer<SessionPrompt.PromptInput>()

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: {
            promptOps: {
              ...stubOps(),
              prompt: (input) => {
                if (input.sessionID !== chat.id) return Effect.never
                injected.resolve(input)
                return Effect.succeed(reply(input, "ack"))
              },
            } satisfies TaskPromptOps,
          },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      // Cancelling writes no output, so the only place a stopped task's findings still
      // exist is the child's own transcript -- and a stop that reported nothing to the
      // parent used to leave it waiting on a message that was never coming.
      yield* record(sessions, result.metadata.sessionId, "found the stale key, ran out of time")
      yield* jobs.cancel(result.metadata.sessionId)
      expect((yield* jobs.wait({ id: result.metadata.sessionId, timeout: 1_000 })).info?.status).toBe("cancelled")

      const part = (yield* Effect.promise(() => injected.promise)).parts[0]
      if (part?.type !== "text") throw new Error("notification was not a text part")
      expect(part.text).toContain(`state="cancelled"`)
      expect(part.text).toContain("Background task stopped: inspect bug")
      expect(part.text).toContain("found the stale key, ran out of time")
    }),
  )

  background.instance("background notifications carry what the task cost and how to resume it", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const sessions = yield* Session.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const injected = defer<SessionPrompt.PromptInput>()
      const child = defer<void>()

      const result = yield* def.execute(
        {
          description: "inspect bug",
          prompt: "look into the cache key path",
          subagent_type: "general",
          background: true,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: {
            promptOps: {
              ...stubOps(),
              prompt: (input) => {
                if (input.sessionID === chat.id) {
                  injected.resolve(input)
                  return Effect.succeed(reply(input, "ack"))
                }
                return Effect.promise(() => child.promise).pipe(Effect.as(reply(input, "background done")))
              },
            } satisfies TaskPromptOps,
          },
          messages: [],
          metadata: () => Effect.void,
          ask: () => Effect.void,
        },
      )

      // The registry times a job but records nothing about what it spent, so the counters
      // come from the child's own messages -- and 10+5+1+2+3 is the same five-term total
      // the stats command reports, so a usage line and the session totals cannot disagree.
      yield* record(sessions, result.metadata.sessionId, "partial", {
        input: 10,
        output: 5,
        reasoning: 1,
        cache: { read: 2, write: 3 },
      })
      child.resolve()
      expect((yield* jobs.wait({ id: result.metadata.sessionId, timeout: 1_000 })).info?.status).toBe("completed")

      const part = (yield* Effect.promise(() => injected.promise)).parts[0]
      if (part?.type !== "text") throw new Error("notification was not a text part")
      expect(part.text).toContain("<total_tokens>21</total_tokens>")
      expect(part.text).toContain("<tool_uses>0</tool_uses>")
      expect(part.text).toMatch(/<duration_ms>\d+<\/duration_ms>/)
      expect(part.text).toContain(`task_output({ task_id: "${result.metadata.sessionId}" })`)
      expect(part.text).toContain(`task({ task_id: "${result.metadata.sessionId}", ... })`)
    }),
  )

  it.instance("notifies a promoted task's parent exactly once", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const { chat, assistant } = yield* seed()
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const ready = defer<void>()
      const done = defer<void>()
      const injected = defer<SessionPrompt.PromptInput>()
      let notifications = 0

      const fiber = yield* def
        .execute(
          { description: "inspect bug", prompt: "look into the cache key path", subagent_type: "general" },
          {
            sessionID: chat.id,
            messageID: assistant.id,
            agent: "build",
            abort: new AbortController().signal,
            extra: {
              promptOps: {
                ...stubOps(),
                prompt: (input) => {
                  if (input.sessionID === chat.id) {
                    notifications++
                    injected.resolve(input)
                    return Effect.succeed(reply(input, "ack"))
                  }
                  ready.resolve()
                  return Effect.promise(() => done.promise).pipe(Effect.as(reply(input, "background done")))
                },
              } satisfies TaskPromptOps,
            },
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.void,
          },
        )
        .pipe(Effect.forkChild)

      yield* Effect.promise(() => ready.promise)
      const job = (yield* jobs.list())[0]
      if (!job) throw new Error("task job not found")
      // Promotion is what arms the notification for a task the user walked away from.
      // Arming it twice must still deliver once.
      yield* jobs.promote(job.id)
      yield* jobs.promote(job.id)
      const result = yield* Fiber.join(fiber)
      expect(result.metadata.background).toBe(true)

      done.resolve()
      expect((yield* jobs.wait({ id: result.metadata.sessionId, timeout: 1_000 })).info?.status).toBe("completed")
      yield* Effect.promise(() => injected.promise)
      yield* Effect.sleep("50 millis")
      expect(notifications).toBe(1)
    }),
  )

  it.instance("cancelling a child run cancels its own pre-runner task job", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const runState = yield* SessionRunState.Service
      const sessions = yield* Session.Service
      const { chat } = yield* seed()
      const child = yield* sessions.create({ parentID: chat.id, title: "child" })

      yield* jobs.start({
        id: child.id,
        type: "task",
        metadata: { parentSessionId: chat.id, sessionId: child.id },
        run: Effect.never,
      })

      yield* runState.cancel(child.id)

      expect((yield* jobs.get(child.id))?.status).toBe("cancelled")
    }),
  )

  it.instance("cancelling a parent run recursively cancels descendant background tasks", () =>
    Effect.gen(function* () {
      const jobs = yield* BackgroundJob.Service
      const runState = yield* SessionRunState.Service
      const sessions = yield* Session.Service
      const { chat } = yield* seed()
      const child = yield* sessions.create({ parentID: chat.id, title: "child" })
      const grandchild = yield* sessions.create({ parentID: child.id, title: "grandchild" })

      yield* jobs.start({
        id: child.id,
        type: "task",
        metadata: { parentSessionId: chat.id, sessionId: child.id },
        run: Effect.never,
      })
      yield* jobs.start({
        id: grandchild.id,
        type: "task",
        metadata: { parentSessionId: child.id, sessionId: grandchild.id },
        run: Effect.never,
      })

      yield* runState.cancel(chat.id)

      expect((yield* jobs.get(child.id))?.status).toBe("cancelled")
      expect((yield* jobs.get(grandchild.id))?.status).toBe("cancelled")
    }),
  )

  it.instance(
    "runs a subagent on an explicitly named provider/model",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "beta-cloud/beta-only",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.model).toEqual(modelRef("beta-cloud", "beta-only"))
        if (Exit.isSuccess(exit)) {
          expect(exit.value.metadata.model).toEqual(modelRef("beta-cloud", "beta-only"))
        }
      }),
    { config: PROVIDERS },
  )

  it.instance(
    "resolves a bare model id against every configured provider",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "alpha-only",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.model).toEqual(modelRef("alpha-cloud", "alpha-only"))
      }),
    { config: PROVIDERS },
  )
  it.instance(
    "an explicit model outranks the one the agent is configured with",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "reviewer",
          model: "beta-cloud/beta-only",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.model).toEqual(modelRef("beta-cloud", "beta-only"))
      }),
    { config: { ...PROVIDERS, agent: { reviewer: { mode: "subagent", model: "alpha-cloud/alpha-only" } } } },
  )

  it.instance(
    "falls back to the agent's own model when the call names none",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "reviewer",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.model).toEqual(modelRef("alpha-cloud", "alpha-only"))
      }),
    { config: { ...PROVIDERS, agent: { reviewer: { mode: "subagent", model: "alpha-cloud/alpha-only" } } } },
  )
  it.instance(
    "inherits the caller's model when neither the call nor the agent names one",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.model).toEqual(modelRef("test", "test-model"))
      }),
    { config: PROVIDERS },
  )

  it.instance(
    "refuses an unknown model and names some it could have had",
    () =>
      Effect.gen(function* () {
        const { exit, children } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "gamma-cloud/nope",
        })

        expect(Exit.isFailure(exit)).toBe(true)
        expect(message(exit)).toContain(`Unknown model "gamma-cloud/nope"`)
        expect(message(exit)).toContain("beta-cloud/beta-only")
        // Resolution happens before the child exists, so a typo costs a tool call and
        // nothing else — no orphan session for the user to wonder about.
        expect(children).toHaveLength(0)
      }),
    { config: PROVIDERS },
  )
  it.instance(
    "refuses a bare model id two providers both answer to",
    () =>
      Effect.gen(function* () {
        const { exit, children } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "shared",
        })

        expect(Exit.isFailure(exit)).toBe(true)
        expect(message(exit)).toContain(`Ambiguous model "shared"`)
        expect(message(exit)).toContain("alpha-cloud/shared")
        expect(message(exit)).toContain("beta-cloud/shared")
        expect(children).toHaveLength(0)
      }),
    { config: PROVIDERS },
  )

  it.instance(
    "settles an ambiguous bare id on the caller's own provider",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "shared",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.model).toEqual(modelRef("test", "shared"))
      }),
    {
      config: {
        ...PROVIDERS,
        provider: {
          ...PROVIDERS.provider,
          test: {
            ...PROVIDERS.provider.test,
            models: { ...PROVIDERS.provider.test.models, shared: { name: "Shared" } },
          },
        },
      },
    },
  )
  it.instance(
    "runs the subagent at the reasoning variant the call asked for",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "alpha-cloud/alpha-only",
          variant: "high",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.variant).toBe("high")
      }),
    { config: PROVIDERS },
  )

  it.instance(
    "refuses a variant the chosen model does not declare",
    () =>
      Effect.gen(function* () {
        const { exit, children } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "alpha-cloud/alpha-only",
          variant: "turbo",
        })

        expect(Exit.isFailure(exit)).toBe(true)
        expect(message(exit)).toContain(`no "turbo" variant`)
        expect(message(exit)).toContain("low, high")
        expect(children).toHaveLength(0)
      }),
    { config: PROVIDERS },
  )
  it.instance(
    "drops the caller's reasoning effort when the subagent changes model",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "beta-cloud/beta-only",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        // The caller is on "xhigh"; an effort chosen for one model means nothing on another.
        expect(seen?.variant).toBeUndefined()
      }),
    { config: PROVIDERS },
  )

  it.instance(
    "keeps the caller's reasoning effort when the model is the caller's own",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "test/test-model",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.variant).toBe("xhigh")
      }),
    { config: PROVIDERS },
  )
  it.instance("offers model and variant to the caller", () =>
    Effect.gen(function* () {
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const properties = Object.keys(def.jsonSchema?.properties ?? {})

      expect(properties).toContain("model")
      expect(properties).toContain("variant")
      expect(def.description).toContain('model="provider/model"')
    }),
  )

  noModels.instance("hides model and variant once the operator turns them off", () =>
    Effect.gen(function* () {
      const tool = yield* TaskTool
      const def = yield* tool.init()
      const properties = Object.keys(def.jsonSchema?.properties ?? {})

      expect(properties).toContain("subagent_type")
      expect(properties).not.toContain("model")
      expect(properties).not.toContain("variant")
      expect(def.description).not.toContain('model="provider/model"')
    }),
  )

  noModels.instance(
    "ignores a model on the call once the operator turns per-agent models off",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "general",
          model: "beta-cloud/beta-only",
          variant: "high",
        })

        // The field still parses -- so the model gets the schema's own complaint if it
        // sends one -- but the deployment bills every subagent to the caller's model.
        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.model).toEqual(modelRef("test", "test-model"))
        expect(seen?.variant).toBe("xhigh")
      }),
    { config: PROVIDERS },
  )
  it.instance(
    "an agent pinned to the caller's own model keeps the caller's reasoning effort",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "sweep call sites",
          prompt: "list every call site",
          subagent_type: "reviewer",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.model).toEqual(modelRef("test", "test-model"))
        expect(seen?.variant).toBe("xhigh")
      }),
    { config: { ...PROVIDERS, agent: { reviewer: { mode: "subagent", model: "test/test-model" } } } },
  )

  it.instance(
    "a fork sent to another model does not carry the caller's reasoning effort there",
    () =>
      Effect.gen(function* () {
        const { exit, seen } = yield* launch({
          description: "keep digging",
          prompt: "carry on from here",
          subagent_type: "fork",
          model: "beta-cloud/beta-only",
        })

        expect(Exit.isSuccess(exit)).toBe(true)
        expect(seen?.model).toEqual(modelRef("beta-cloud", "beta-only"))
        expect(seen?.variant).toBeUndefined()
      }),
    { config: PROVIDERS },
  )

  const SCHEMA = {
    type: "object",
    properties: { verdict: { type: "string" }, files: { type: "array", items: { type: "string" } } },
    required: ["verdict"],
  }

  it.instance("asks the subagent for the requested shape and hands back its object", () =>
    Effect.gen(function* () {
      const { exit, seen } = yield* launch(
        { description: "audit the parser", prompt: "check every call site", subagent_type: "general", schema: SCHEMA },
        { structured: { verdict: "clean", files: ["src/a.ts"] } },
      )

      // The engine that enforces the shape is `session/prompt.ts`, so what this tool owes
      // the caller is the format on the child's own turn -- not a parser for its prose.
      expect(seen?.format).toEqual({ type: "json_schema", schema: SCHEMA, retryCount: 0 })
      expect(Exit.isSuccess(exit)).toBe(true)
      if (!Exit.isSuccess(exit)) return
      expect(JSON.parse(taskResult(exit.value.output))).toEqual({ verdict: "clean", files: ["src/a.ts"] })
    }),
  )

  it.instance("fails loudly when a subagent asked for a shape produces none", () =>
    Effect.gen(function* () {
      // A required tool choice can end a turn with no text part at all, so the failure
      // mode this pins is an empty string that reads like a successful empty answer.
      const { exit } = yield* launch(
        { description: "audit the parser", prompt: "check every call site", subagent_type: "general", schema: SCHEMA },
        { empty: true },
      )

      expect(Exit.isFailure(exit)).toBe(true)
      expect(message(exit)).toContain("did not produce output matching the requested schema")
      expect(message(exit)).toContain("drop schema")
    }),
  )

  it.instance("rejects a schema that asks for nothing", () =>
    Effect.gen(function* () {
      const { exit, children } = yield* launch({
        description: "audit the parser",
        prompt: "check every call site",
        subagent_type: "general",
        schema: {},
      })

      expect(Exit.isFailure(exit)).toBe(true)
      expect(message(exit)).toContain("non-empty JSON Schema")
      // Rejected before anything was created, the same as an unknown model is.
      expect(children).toHaveLength(0)
    }),
  )

  it.instance("offers schema to the caller", () =>
    Effect.gen(function* () {
      const tool = yield* TaskTool
      const def = yield* tool.init()

      expect(Object.keys(def.jsonSchema?.properties ?? {})).toContain("schema")
      expect(def.description).toContain("Structured results:")
    }),
  )

  noSchema.instance("hides schema once the operator turns it off", () =>
    Effect.gen(function* () {
      const tool = yield* TaskTool
      const def = yield* tool.init()

      expect(Object.keys(def.jsonSchema?.properties ?? {})).not.toContain("schema")
      expect(def.description).not.toContain("Structured results:")
    }),
  )

  noSchema.instance("ignores a schema on the call once the operator turns it off", () =>
    Effect.gen(function* () {
      const { exit, seen } = yield* launch({
        description: "audit the parser",
        prompt: "check every call site",
        subagent_type: "general",
        schema: SCHEMA,
      })

      // The field still parses, so a call that sends it gets the ordinary written
      // report rather than a half-applied mode or a schema complaint.
      expect(Exit.isSuccess(exit)).toBe(true)
      expect(seen?.format).toBeUndefined()
      if (!Exit.isSuccess(exit)) return
      expect(taskResult(exit.value.output)).toBe("done")
    }),
  )
})
