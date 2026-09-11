import { describe, expect, test } from "bun:test"
import {
  formatModel,
  projectActiveWorkflow,
  projectChildSessions,
  projectToolTasks,
  projectWorkflow,
} from "./background-tasks-model"

const now = Date.now()
const active = (...ids: string[]) => new Set(ids)

const child = (id: string, title: string, model: unknown = "claude-sonnet-5") => ({
  id,
  parentID: "parent",
  title,
  agent: "general",
  model,
  tokens: { input: 100, output: 20, reasoning: 5 },
  time: { created: now - 10_000, updated: now - 1_000 },
})

describe("background task projections", () => {
  test("empty runtime data produces no tasks or workflow", () => {
    expect(projectToolTasks([], active(), "parent")).toEqual([])
    expect(projectChildSessions([], active())).toEqual([])
    expect(
      projectActiveWorkflow({ parts: [], children: [], activeSessionIDs: active(), ownerSessionID: "parent" }),
    ).toBeUndefined()
  })

  test("stale task running state is stopped and cannot be cancelled", () => {
    const tasks = projectToolTasks(
      [
        {
          id: "task-call",
          type: "tool",
          tool: "task",
          state: {
            status: "running",
            input: { description: "Inspect repository" },
            metadata: { sessionId: "child-1" },
          },
        },
      ],
      active(),
      "parent",
    )

    expect(tasks).toEqual([
      expect.objectContaining({
        title: "Inspect repository",
        status: "Stopped",
        childSessionId: "child-1",
        stopSessionId: undefined,
      }),
    ])
  })

  test("live task uses its real child session as the stop target", () => {
    const [task] = projectToolTasks(
      [
        {
          id: "task-call",
          type: "tool",
          tool: "task",
          state: {
            status: "running",
            input: { description: "Run checks" },
            metadata: { sessionId: "child-1" },
          },
        },
      ],
      active("child-1"),
      "parent",
    )

    expect(task).toMatchObject({ status: "Running", stopSessionId: "child-1" })
  })

  test("bash running state follows the owning session liveness", () => {
    const part = {
      id: "bash-call",
      type: "tool",
      tool: "bash",
      state: { status: "running", input: { command: "bun test" } },
    }

    expect(projectToolTasks([part], active(), "parent")[0]?.status).toBe("Stopped")
    expect(projectToolTasks([part], active("parent"), "parent")[0]?.status).toBe("Running")
    expect(projectToolTasks([part], active("parent"))[0]?.status).toBe("Stopped")
  })

  test("child rows already represented by task metadata are excluded", () => {
    const rows = projectChildSessions(
      [child("child-1", "Run checks"), child("child-2", "Review changes")],
      active("child-1"),
      new Set(["child-1"]),
    )

    expect(rows.map((row) => row.id)).toEqual(["child-2"])
    expect(rows[0]?.status).toBe("Completed")
  })

  test("model formatting never invents a model", () => {
    expect(formatModel(undefined)).toBe("Unknown")
    expect(formatModel({ providerID: "anthropic", modelID: "claude-opus-5" })).toBe("anthropic/claude-opus-5")
  })

  test("workflow uses only real active metadata and child usage", () => {
    const children = [
      child("agent-1", "review", { providerID: "anthropic", modelID: "claude-opus-5" }),
      child("agent-2", "review", null),
    ]
    const workflow = projectWorkflow({
      part: {
        id: "workflow-call",
        type: "tool",
        tool: "workflow",
        state: {
          status: "running",
          title: "review-changes",
          time: { start: now - 30_000 },
          metadata: {
            name: "review-changes",
            agents: [
              { label: "review", phase: "Review", state: "done" },
              { label: "review", phase: "Review", state: "running" },
            ],
          },
        },
      },
      children,
      activeSessionIDs: active("agent-2"),
    })

    expect(workflow).toMatchObject({
      title: "review-changes",
      agentCount: 2,
      tokenCount: 250,
      phases: [
        {
          name: "Review",
          completedCount: 1,
          totalCount: 2,
          agents: [
            { sessionId: "agent-1", model: "anthropic/claude-opus-5", tokens: 125, status: "Completed" },
            { sessionId: "agent-2", model: "Unknown", tokens: 125, status: "Running" },
          ],
        },
      ],
    })
    expect(workflow?.duration).not.toBe("36m 06s")
  })

  test("completed workflows are hidden and the latest active workflow wins", () => {
    const parts = [
      {
        id: "completed",
        type: "tool",
        tool: "workflow",
        state: { status: "completed", title: "old", metadata: { agents: [] } },
      },
      {
        id: "first-running",
        type: "tool",
        tool: "workflow",
        state: { status: "running", title: "first", metadata: { agents: [] } },
      },
      {
        id: "latest-running",
        type: "tool",
        tool: "workflow",
        state: { status: "pending", title: "latest", metadata: { agents: [] } },
      },
    ]

    expect(projectWorkflow({ part: parts[0], children: [], activeSessionIDs: active() })).toBeUndefined()
    expect(
      projectActiveWorkflow({
        parts,
        children: [],
        activeSessionIDs: active("parent"),
        ownerSessionID: "parent",
      })?.title,
    ).toBe("latest")
    expect(
      projectActiveWorkflow({ parts, children: [], activeSessionIDs: active(), ownerSessionID: "parent" }),
    ).toBeUndefined()
  })
})
