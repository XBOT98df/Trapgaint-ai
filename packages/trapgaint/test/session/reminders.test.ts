import { expect } from "bun:test"
import { AppNodeBuilder } from "@trapgaint-ai/core/effect/app-node-builder"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { SessionV1 } from "@trapgaint-ai/core/v1/session"
import { Effect } from "effect"
import { Agent } from "@/agent/agent"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Permission } from "@/permission"
import { Session } from "@/session/session"
import { SessionReminders } from "../../src/session/reminders"
import { MessageID, SessionID } from "../../src/session/schema"
import { testEffect } from "../lib/effect"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([Session.node, FSUtil.node, RuntimeFlags.node]), [
    // These tests cover the non-experimental branch; the flag has its own path.
    [RuntimeFlags.node, RuntimeFlags.layer({ experimentalPlanMode: false })],
  ]),
)

const sessionID = SessionID.make("ses_reminders_test")

const message = (role: "user" | "assistant", agent?: string) =>
  ({
    info: { id: MessageID.ascending(), sessionID, role, agent, time: { created: Date.now() } },
    parts: [],
  }) as unknown as SessionV1.WithParts

const agent = (name: string) =>
  ({ name, mode: "primary", permission: Permission.fromConfig({}), options: {} }) satisfies Agent.Info

const apply = (messages: SessionV1.WithParts[], name: string) =>
  SessionReminders.apply({
    messages,
    agent: agent(name),
    session: { id: sessionID } as unknown as Session.Info,
  }).pipe(Effect.map((result) => result.at(-1)!.parts.map((part) => (part.type === "text" ? part.text : part.type))))

const switched = (texts: string[]) => texts.some((text) => text.includes("mode has changed from plan to build"))

it.instance("the build switch notice lands on the turn after the last plan reply", () =>
  Effect.gen(function* () {
    const texts = yield* apply([message("user"), message("assistant", "plan"), message("user")], "build")
    expect(switched(texts)).toBe(true)
  }),
)

// "Your operational mode has changed" is a transition notice. Asking whether the
// session had *ever* used the plan agent re-announced the switch on every build
// turn for the rest of the session — a stale claim, and tokens on every request.
it.instance("the build switch notice is not repeated on later build turns", () =>
  Effect.gen(function* () {
    const texts = yield* apply(
      [message("user"), message("assistant", "plan"), message("user"), message("assistant", "build"), message("user")],
      "build",
    )
    expect(switched(texts)).toBe(false)
  }),
)

it.instance("switching back to plan and out again announces the switch again", () =>
  Effect.gen(function* () {
    const texts = yield* apply(
      [
        message("user"),
        message("assistant", "plan"),
        message("user"),
        message("assistant", "build"),
        message("user"),
        message("assistant", "plan"),
        message("user"),
      ],
      "build",
    )
    expect(switched(texts)).toBe(true)
  }),
)

it.instance("a session that never planned gets no switch notice", () =>
  Effect.gen(function* () {
    const texts = yield* apply([message("user"), message("assistant", "build"), message("user")], "build")
    expect(switched(texts)).toBe(false)
  }),
)

it.instance("the plan agent still gets its own prompt", () =>
  Effect.gen(function* () {
    const texts = yield* apply([message("user")], "plan")
    expect(texts).toHaveLength(1)
    expect(switched(texts)).toBe(false)
    expect(texts[0]).not.toContain("plan_exit")
  }),
)

it.instance("desktop offers Plan approval only when enabled and otherwise explains the manual mode switch", () =>
  Effect.gen(function* () {
    const flags = yield* RuntimeFlags.Service
    const reminder = Effect.fnUntraced(function* (disabled?: "turn" | "session") {
      const user = message("user", "plan")
      if (disabled === "turn" && user.info.role === "user") user.info.tools = { plan_exit: false }
      yield* SessionReminders.apply({
        messages: [user],
        agent: agent("plan"),
        session: {
          id: sessionID,
          permission: disabled === "session" ? Permission.fromConfig({ plan_exit: "deny" }) : [],
        } as Session.Info,
      }).pipe(Effect.provideService(RuntimeFlags.Service, { ...flags, client: "desktop" }))
      return user.parts[0]?.type === "text" ? user.parts[0].text : ""
    })

    const enabled = yield* reminder()
    expect(enabled).toContain("call plan_exit once")
    expect(enabled).toContain("READ-ONLY")
    for (const disabled of [yield* reminder("turn"), yield* reminder("session")]) {
      expect(disabled).not.toContain("plan_exit")
      expect(disabled).toContain("select Agent in the mode picker")
    }
  }),
)
