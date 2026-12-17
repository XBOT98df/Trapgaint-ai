import { describe, expect, test } from "bun:test"
import type { TextPart, UserMessage } from "@trapgaint-ai/sdk/v2/client"
import { approvedPlanExit, hasCustomAgent, planModeTarget, resolveAgent, showWorkbenchAgentPicker } from "./local-agent"

describe("hasCustomAgent", () => {
  test("detects explicitly custom agents", () => {
    expect(hasCustomAgent([{ native: true }, { native: false }])).toBe(true)
  })

  test("ignores built-in and unclassified agents", () => {
    expect(hasCustomAgent([{ native: true }, {}])).toBe(false)
  })
})

describe("workbench agent picker", () => {
  test("keeps an exit from Plan and custom agents when the picker is disabled", () => {
    expect(showWorkbenchAgentPicker(false, "plan")).toBe(true)
    expect(showWorkbenchAgentPicker(false, "custom")).toBe(true)
  })

  test("honors the picker preference again in Build", () => {
    expect(showWorkbenchAgentPicker(false, "build")).toBe(false)
    expect(showWorkbenchAgentPicker(true, "build")).toBe(true)
    expect(showWorkbenchAgentPicker(false, "")).toBe(false)
  })
})

describe("Plan mode shortcut", () => {
  const options = ["review", "build", "plan"]

  test("switches to Plan and returns to the prior agent", () => {
    expect(planModeTarget(options, "build")).toBe("plan")
    expect(planModeTarget(options, "review")).toBe("plan")
    expect(planModeTarget(options, "plan", "review")).toBe("review")
  })

  test("uses a valid fallback after changing workspaces or reopening a chat", () => {
    expect(planModeTarget(options, "plan", "gone")).toBe("build")
    expect(planModeTarget(options, "plan")).toBe("build")
    expect(planModeTarget(["plan", "review"], "plan")).toBe("review")
  })

  test("leaves Tab navigation alone when no switch is possible", () => {
    expect(planModeTarget(["build"], "build")).toBeUndefined()
    expect(planModeTarget(["plan"], "plan")).toBeUndefined()
    expect(planModeTarget([], "")).toBeUndefined()
  })
})

describe("desktop Plan approval", () => {
  const sessionID = "ses_1"
  const user: UserMessage = {
    id: "msg_exit",
    role: "user",
    agent: "build",
    sessionID,
    time: { created: 2 },
    model: { providerID: "test", modelID: "test" },
  }
  const part: TextPart = {
    type: "text",
    id: "prt_exit",
    sessionID,
    messageID: user.id,
    synthetic: true,
    metadata: { planExit: true },
    text: "Approved",
  }
  const input = {
    sessionID,
    selection: { agent: "plan" },
    messages: [user],
    parts: { [user.id]: [part] },
  }

  test("waits for both the handoff and its synthetic marker in live or restored history", () => {
    expect(approvedPlanExit({ ...input, messages: [] })).toBe(false)
    expect(approvedPlanExit({ ...input, parts: {} })).toBe(false)
    expect(approvedPlanExit(input)).toBe(true)
    expect(approvedPlanExit({ ...input, selection: { agent: "plan", agentSelectedAt: 1 } })).toBe(true)
  })

  test("ignores ordinary messages, unrelated synthetic prompts, and other sessions", () => {
    for (const item of [
      { ...part, synthetic: false },
      { ...part, metadata: undefined },
      { ...part, metadata: { planExit: "true" } },
      { ...part, sessionID: "other" },
      { ...part, messageID: "other" },
    ]) {
      expect(approvedPlanExit({ ...input, parts: { [user.id]: [item] } })).toBe(false)
    }
    expect(approvedPlanExit({ ...input, sessionID: "other" })).toBe(false)
    expect(approvedPlanExit({ ...input, messages: [{ ...user, agent: "plan" }] })).toBe(false)
  })

  test("replaying an approval preserves a newer message or manual agent choice", () => {
    const newer = { ...user, id: "msg_next", time: { created: 3 }, agent: "plan" }
    expect(approvedPlanExit({ ...input, messages: [user, newer] })).toBe(false)
    expect(approvedPlanExit({ ...input, selection: { agent: "review" } })).toBe(false)
    expect(approvedPlanExit({ ...input, selection: { agent: "build" } })).toBe(false)
    expect(approvedPlanExit({ ...input, selection: { agent: "plan", agentSelectedAt: 2 } })).toBe(false)
    expect(approvedPlanExit({ ...input, selection: { agent: "plan", agentSelectedAt: 3 } })).toBe(false)
  })
})

describe("resolveAgent", () => {
  const agents = [{ name: "plan" }, { name: "build" }, { name: "custom" }]

  test("uses the requested available agent", () => {
    expect(resolveAgent(agents, "custom")?.name).toBe("custom")
  })

  test("defaults to build", () => {
    expect(resolveAgent(agents)?.name).toBe("build")
    expect(resolveAgent(agents, "missing")?.name).toBe("build")
  })

  test("uses the first agent when build is unavailable", () => {
    expect(resolveAgent([{ name: "custom" }], "missing")?.name).toBe("custom")
  })
})
