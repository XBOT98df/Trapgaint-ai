import { describe, expect, test } from "bun:test"
import type { UiI18n } from "@trapgaint-ai/ui/context/i18n"
import {
  agentListSubtitle,
  compactTokens,
  contextSubtitle,
  currentTimeSubtitle,
  executeSubtitle,
  formatElapsed,
  formatSeconds,
  lspSubtitle,
  mcpAuthSubtitle,
  mcpResourceSubtitle,
  mcpResourcesSubtitle,
  memorySubtitle,
  newContextWindowSubtitle,
  planEnterSubtitle,
  readRange,
  readSubtitle,
  scheduleSubtitle,
  searchScope,
  searchSubtitle,
  sendMessageSubtitle,
  sleepSubtitle,
  taskBoardSubtitle,
  taskControlSubtitle,
  unifiedExecSubtitle,
  worktreeSubtitle,
} from "./tool-subtitle"

/** The real dictionary is not the thing under test here; what matters is which key a
 *  subtitle reaches for and what it interpolates, so the stub echoes both back. */
const i18n = {
  t: (key: string, values?: Record<string, unknown>) =>
    values && Object.keys(values).length ? `${key}(${JSON.stringify(values)})` : key,
} as unknown as UiI18n

describe("compactTokens", () => {
  test("reads counts as magnitudes", () => {
    expect(compactTokens(0)).toBe("0")
    expect(compactTokens(999)).toBe("999")
    expect(compactTokens(1000)).toBe("1k")
    expect(compactTokens(9_500)).toBe("9.5k")
    expect(compactTokens(118_432)).toBe("118k")
    expect(compactTokens(1_500_000)).toBe("1.5M")
  })

  test("has nothing to say about a non-count", () => {
    expect(compactTokens(-1)).toBeUndefined()
    expect(compactTokens(Number.NaN)).toBeUndefined()
    expect(compactTokens(Number.POSITIVE_INFINITY)).toBeUndefined()
    expect(compactTokens("1000")).toBeUndefined()
    expect(compactTokens(undefined)).toBeUndefined()
  })
})

describe("formatSeconds", () => {
  test("writes seconds the way the tool does", () => {
    expect(formatSeconds(0)).toBe("0s")
    expect(formatSeconds(0.25)).toBe("0.3s")
    expect(formatSeconds(12)).toBe("12s")
    expect(formatSeconds(120)).toBe("2m")
    expect(formatSeconds(123)).toBe("2m 3s")
  })

  test("has nothing to say about a non-duration", () => {
    expect(formatSeconds(-2)).toBeUndefined()
    expect(formatSeconds(Number.NaN)).toBeUndefined()
    expect(formatSeconds("12")).toBeUndefined()
  })
})

describe("searchScope", () => {
  test("keeps the last couple of segments", () => {
    expect(searchScope("/repo/packages/ui/src")).toBe("ui/src")
    expect(searchScope("packages\\ui")).toBe("packages/ui")
    expect(searchScope("src")).toBe("src")
  })

  test("says nothing for the project root", () => {
    expect(searchScope(".")).toBeUndefined()
    expect(searchScope("  ")).toBeUndefined()
    expect(searchScope(undefined)).toBeUndefined()
  })
})

describe("searchSubtitle", () => {
  test("pairs the pattern with where it ran", () => {
    expect(searchSubtitle("shimmer", "/repo/packages/ui", i18n)).toBe(
      'ui.messagePart.search.in({"pattern":"shimmer","path":"packages/ui"})',
    )
  })

  test("falls back to whichever half it has", () => {
    expect(searchSubtitle("shimmer", ".", i18n)).toBe("shimmer")
    expect(searchSubtitle(" ", "/repo/packages/ui", i18n)).toBe("packages/ui")
    expect(searchSubtitle(undefined, undefined, i18n)).toBeUndefined()
  })
})

describe("contextSubtitle", () => {
  test("leads with how much room is left", () => {
    expect(contextSubtitle({ usable: 200_000, remaining: 118_432, usedPercent: 41 }, i18n)).toBe(
      'ui.tool.context.subtitle({"percent":41,"remaining":"118k"})',
    )
  })

  test("admits it when the model publishes no window", () => {
    expect(contextSubtitle({ usable: 0 }, i18n)).toBe("ui.tool.context.unknown")
    expect(contextSubtitle(undefined, i18n)).toBe("ui.tool.context.unknown")
  })

  test("stays quiet rather than guessing a half-reported budget", () => {
    expect(contextSubtitle({ usable: 200_000, usedPercent: 41 }, i18n)).toBeUndefined()
    expect(contextSubtitle({ usable: 200_000, remaining: 118_432 }, i18n)).toBeUndefined()
  })
})

describe("sleepSubtitle", () => {
  test("the reason it waited beats the time it waited", () => {
    expect(sleepSubtitle({ reason: "waiting on CI", seconds: 30 }, { waited: 30 }, i18n)).toBe("waiting on CI")
  })

  test("reports the time actually spent when the wait was cut short", () => {
    expect(sleepSubtitle({ seconds: 30 }, { waited: 4.2, aborted: true }, i18n)).toBe(
      'ui.tool.sleep.interrupted({"duration":"4.2s"})',
    )
  })

  test("prefers the measured wait, and the requested one before it lands", () => {
    expect(sleepSubtitle({ seconds: 30 }, { waited: 31 }, i18n)).toBe('ui.tool.sleep.waited({"duration":"31s"})')
    expect(sleepSubtitle({ seconds: 90 }, undefined, i18n)).toBe('ui.tool.sleep.waited({"duration":"1m 30s"})')
    expect(sleepSubtitle({ seconds: 90 }, { waited: 0 }, i18n)).toBe('ui.tool.sleep.waited({"duration":"1m 30s"})')
  })

  test("shows only its verb when it knows neither", () => {
    expect(sleepSubtitle({}, undefined, i18n)).toBeUndefined()
    expect(sleepSubtitle({ reason: "   " }, undefined, i18n)).toBeUndefined()
  })
})

describe("formatElapsed", () => {
  test("says the coarsest true thing about a session's age", () => {
    expect(formatElapsed(0)).toBe("0s")
    expect(formatElapsed(45_000)).toBe("45s")
    expect(formatElapsed(12 * 60_000)).toBe("12m")
    expect(formatElapsed(2 * 3600_000 + 14 * 60_000)).toBe("2h 14m")
    expect(formatElapsed(3 * 3600_000)).toBe("3h")
    expect(formatElapsed(3 * 86_400_000 + 4 * 3600_000)).toBe("3d 4h")
    expect(formatElapsed(2 * 86_400_000)).toBe("2d")
  })

  test("has nothing to say about a non-duration", () => {
    expect(formatElapsed(-1)).toBeUndefined()
    expect(formatElapsed("soon")).toBeUndefined()
    expect(formatElapsed(undefined)).toBeUndefined()
  })
})

describe("currentTimeSubtitle", () => {
  test("shows the instant in the zone the call asked about", () => {
    expect(currentTimeSubtitle({ iso: "2026-08-15T17:06:00.000Z", timezone: "UTC" })).toBe("Aug 15 at 5:06 PM UTC")
    expect(currentTimeSubtitle({ iso: "2026-08-15T17:06:00.000Z", timezone: "UTC", requested: "Asia/Kolkata" })).toBe(
      "Aug 15 at 10:36 PM GMT+5:30",
    )
  })

  test("falls back rather than trusting a zone the browser rejects", () => {
    expect(currentTimeSubtitle({ iso: "2026-08-15T17:06:00.000Z", requested: "Mars/Olympus_Mons" })).toBe(
      "2026-08-15T17:06:00.000Z",
    )
  })

  test("stays quiet without a reported instant", () => {
    expect(currentTimeSubtitle(undefined)).toBeUndefined()
    expect(currentTimeSubtitle({ timezone: "UTC" })).toBeUndefined()
    expect(currentTimeSubtitle({ iso: "not a time" })).toBeUndefined()
  })
})

describe("unifiedExecSubtitle", () => {
  test("the command is what the row is about", () => {
    expect(unifiedExecSubtitle({ command: "bun test", sessionID: "s1" }, undefined)).toBe("bun test")
    expect(unifiedExecSubtitle({ sessionID: "s1" }, { command: "bun test" })).toBe("bun test")
  })

  test("falls back to the session that answered", () => {
    expect(unifiedExecSubtitle({ sessionID: "s1", input: "y\n" }, undefined)).toBe("s1")
    expect(unifiedExecSubtitle({}, { sessionID: "s2" })).toBe("s2")
  })

  test("says nothing while a bare list call is in flight", () => {
    expect(unifiedExecSubtitle({}, undefined)).toBeUndefined()
    expect(unifiedExecSubtitle({ command: "  " }, {})).toBeUndefined()
  })
})

describe("lspSubtitle", () => {
  test("names the operation and the file it asked about", () => {
    expect(lspSubtitle({ operation: "definition", filePath: "packages/trapgaint/src/tool/lsp.ts" })).toBe(
      "definition tool/lsp.ts",
    )
  })

  test("uses the query when there is no file", () => {
    expect(lspSubtitle({ operation: "symbols", query: "ToolRegistry" })).toBe("symbols ToolRegistry")
    expect(lspSubtitle({ query: "ToolRegistry" })).toBe("ToolRegistry")
    expect(lspSubtitle({ operation: "diagnostics" })).toBe("diagnostics")
  })

  test("says nothing about an empty call", () => {
    expect(lspSubtitle({})).toBeUndefined()
    expect(lspSubtitle(undefined)).toBeUndefined()
  })
})

describe("executeSubtitle", () => {
  test("counts the calls the script made", () => {
    expect(executeSubtitle({ toolCalls: [{ name: "read" }] }, i18n)).toBe('ui.tool.execute.calls.one({"count":1})')
    expect(executeSubtitle({ toolCalls: [{ name: "read" }, { name: "grep" }] }, i18n)).toBe(
      'ui.tool.execute.calls.other({"count":2})',
    )
  })

  test("says nothing about a script that called nothing", () => {
    expect(executeSubtitle({ toolCalls: [] }, i18n)).toBeUndefined()
    expect(executeSubtitle({}, i18n)).toBeUndefined()
    expect(executeSubtitle(undefined, i18n)).toBeUndefined()
  })
})

describe("planEnterSubtitle", () => {
  test("tells an accepted plan from a declined one", () => {
    expect(planEnterSubtitle({ accepted: true }, i18n)).toBe("ui.tool.planEnter.accepted")
    expect(planEnterSubtitle({ accepted: false }, i18n)).toBe("ui.tool.planEnter.declined")
    expect(planEnterSubtitle({ accepted: false, reason: "not yet" }, i18n)).toBe("not yet")
  })

  test("says nothing while the question is still open", () => {
    expect(planEnterSubtitle({}, i18n)).toBeUndefined()
    expect(planEnterSubtitle(undefined, i18n)).toBeUndefined()
  })
})

describe("mcp resource subtitles", () => {
  test("counts documents and names their servers", () => {
    expect(mcpResourcesSubtitle({ servers: ["weather", "github"], resources: 10, templates: 2 }, i18n)).toBe(
      'ui.tool.mcpResources.count({"count":12,"servers":"weather, github"})',
    )
    expect(mcpResourcesSubtitle({ servers: ["weather"], resources: 0, templates: 0 }, i18n)).toBe(
      "ui.tool.mcpResources.none",
    )
    expect(mcpResourcesSubtitle({ servers: [] }, i18n)).toBeUndefined()
    expect(mcpResourcesSubtitle(undefined, i18n)).toBeUndefined()
  })

  test("identifies a document by its uri, falling back to the call's own", () => {
    expect(mcpResourceSubtitle({ uri: "file:///a" }, { uri: "file:///b" })).toBe("file:///b")
    expect(mcpResourceSubtitle({ uri: "file:///a", server: "docs" }, undefined)).toBe("file:///a")
    expect(mcpResourceSubtitle({ server: "docs" }, undefined)).toBe("docs")
    expect(mcpResourceSubtitle(undefined, undefined)).toBeUndefined()
  })

  test("reports where a sign-in ended up", () => {
    expect(mcpAuthSubtitle({ action: "login", server: "github" }, { server: "github", status: "signed in" })).toBe(
      "github: signed in",
    )
    expect(mcpAuthSubtitle({ action: "status" }, undefined)).toBe("status")
    expect(mcpAuthSubtitle({ action: "login", server: "github" }, undefined)).toBe("github")
    expect(mcpAuthSubtitle(undefined, undefined)).toBeUndefined()
  })
})

describe("subagent subtitles", () => {
  test("reports how much is still in flight", () => {
    expect(agentListSubtitle({ count: 5, running: 2 }, i18n)).toBe('ui.tool.agentList.running({"running":2,"count":5})')
    expect(agentListSubtitle({ count: 3 }, i18n)).toBe('ui.tool.agentList.running({"running":0,"count":3})')
    expect(agentListSubtitle({ count: 0 }, i18n)).toBe("ui.tool.agentList.none")
    expect(agentListSubtitle({}, i18n)).toBeUndefined()
  })

  test("names the task and the state it was in", () => {
    expect(taskControlSubtitle({ task_id: "tsk_1" }, { task_id: "tsk_1", status: "running" })).toBe("tsk_1 running")
    expect(taskControlSubtitle({ task_id: "tsk_1" }, undefined)).toBe("tsk_1")
    expect(taskControlSubtitle(undefined, { status: "stopped" })).toBe("stopped")
    expect(taskControlSubtitle(undefined, undefined)).toBeUndefined()
  })
})

describe("worktreeSubtitle", () => {
  test("names a new worktree, and says what became of an old one", () => {
    expect(worktreeSubtitle({ name: "retry auth" }, undefined, i18n)).toBe("retry auth")
    expect(worktreeSubtitle({}, { name: "retry auth", directory: "/tmp/wt" }, i18n)).toBe("retry auth")
    expect(worktreeSubtitle({ action: "remove" }, { name: "retry auth", action: "remove", removed: true }, i18n)).toBe(
      "retry auth — ui.tool.exitWorktree.removed",
    )
    expect(worktreeSubtitle({ action: "keep" }, { name: "retry auth", action: "keep", removed: false }, i18n)).toBe(
      "retry auth — ui.tool.exitWorktree.kept",
    )
    // A refused removal is not a removal, and must not read like one.
    expect(worktreeSubtitle({ action: "remove" }, { action: "remove", removed: false }, i18n)).toBe(
      "ui.tool.exitWorktree.kept",
    )
  })

  test("falls back to the tail of the directory", () => {
    expect(worktreeSubtitle({ directory: "/Users/me/project/.worktrees/fix" }, undefined, i18n)).toBe(".worktrees/fix")
    expect(worktreeSubtitle(undefined, undefined, i18n)).toBeUndefined()
  })
})

describe("taskBoardSubtitle", () => {
  test("a listing reports how much is open", () => {
    expect(taskBoardSubtitle({}, { count: 7, open: 3 }, i18n)).toBe('ui.tool.taskBoard.count({"open":3,"count":7})')
    expect(taskBoardSubtitle({}, { count: 0, open: 0 }, i18n)).toBe("ui.tool.taskBoard.empty")
  })

  test("a single task leads with its id", () => {
    expect(taskBoardSubtitle({}, { id: "3", subject: "Fix login", status: "pending" }, i18n)).toBe("#3 Fix login")
    expect(taskBoardSubtitle({ taskId: "3" }, { id: "3", status: "completed" }, i18n)).toBe(
      'ui.tool.taskBoard.status({"id":"3","status":"completed"})',
    )
    expect(taskBoardSubtitle({ taskId: "3" }, undefined, i18n)).toBe('ui.tool.taskBoard.task({"id":"3"})')
    expect(taskBoardSubtitle({ subject: "Fix login" }, undefined, i18n)).toBe("Fix login")
    expect(taskBoardSubtitle(undefined, undefined, i18n)).toBeUndefined()
  })
})

describe("memorySubtitle", () => {
  test("names the file, or counts them when none was named", () => {
    expect(memorySubtitle({ name: "runbook.md" }, { files: 4 }, i18n)).toBe("runbook.md")
    expect(memorySubtitle({}, { files: 1 }, i18n)).toBe('ui.tool.memory.files.one({"count":1})')
    expect(memorySubtitle({}, { files: 4 }, i18n)).toBe('ui.tool.memory.files.other({"count":4})')
    expect(memorySubtitle({}, { files: 0 }, i18n)).toBe('ui.tool.memory.files.other({"count":0})')
    expect(memorySubtitle(undefined, undefined, i18n)).toBeUndefined()
  })
})

describe("sendMessageSubtitle", () => {
  test("prefers what was said, then where it landed", () => {
    expect(sendMessageSubtitle({ summary: "start task 1" }, { task_id: "tsk_1" }, i18n)).toBe("start task 1")
    expect(sendMessageSubtitle({ task_id: "tsk_1" }, { task_id: "tsk_1", delivery: "queued" }, i18n)).toBe(
      'ui.tool.sendMessage.queued({"target":"tsk_1"})',
    )
    expect(sendMessageSubtitle({ task_id: "tsk_1" }, { task_id: "tsk_1", delivery: "resumed" }, i18n)).toBe(
      'ui.tool.sendMessage.resumed({"target":"tsk_1"})',
    )
    expect(sendMessageSubtitle({}, undefined, i18n)).toBeUndefined()
  })
})

describe("newContextWindowSubtitle", () => {
  test("counts what was folded away", () => {
    expect(newContextWindowSubtitle({ requested: true, messages: 1 }, i18n)).toBe(
      'ui.tool.newContextWindow.messages.one({"count":1})',
    )
    expect(newContextWindowSubtitle({ requested: true, messages: 42 }, i18n)).toBe(
      'ui.tool.newContextWindow.messages.other({"count":42})',
    )
  })

  test("a call that changed nothing does not read like one that did", () => {
    expect(newContextWindowSubtitle({ requested: false, messages: 42 }, i18n)).toBe("ui.tool.newContextWindow.declined")
    expect(newContextWindowSubtitle(undefined, i18n)).toBeUndefined()
  })
})

describe("scheduleSubtitle", () => {
  test("a new schedule shows the expression itself", () => {
    expect(
      scheduleSubtitle({ action: "create", cron: "0 9 * * 1-5" }, { action: "create", cron: "0 9 * * 1-5" }, i18n),
    ).toBe("0 9 * * 1-5")
    expect(
      scheduleSubtitle(
        { action: "create", label: "standup", cron: "0 9 * * 1-5" },
        { action: "create", cron: "0 9 * * 1-5" },
        i18n,
      ),
    ).toBe("standup — 0 9 * * 1-5")
  })

  test("a listing counts them and a delete names the one that went", () => {
    expect(scheduleSubtitle({ action: "list" }, { action: "list", count: 1 }, i18n)).toBe(
      'ui.tool.schedule.count.one({"count":1})',
    )
    expect(scheduleSubtitle({ action: "list" }, { action: "list", count: 3 }, i18n)).toBe(
      'ui.tool.schedule.count.other({"count":3})',
    )
    expect(scheduleSubtitle({ action: "delete", id: "2" }, { action: "delete", id: "2", count: 0 }, i18n)).toBe(
      'ui.tool.schedule.deleted({"id":"2"})',
    )
    expect(scheduleSubtitle(undefined, undefined, i18n)).toBeUndefined()
  })
})

describe("readRange", () => {
  const display = (lineStart: number, lineEnd: number, totalLines: number) => ({
    display: { type: "file", lineStart, lineEnd, totalLines },
  })

  test("names the lines the tool actually served", () => {
    expect(readRange({ filePath: "a.ts", offset: 120, limit: 160 }, display(120, 279, 517), i18n)).toBe("120–279")
  })

  test("a read of the whole file has no range to add", () => {
    expect(readRange({ filePath: "a.ts" }, display(1, 40, 40), i18n)).toBeUndefined()
    expect(readRange({ filePath: "a.ts", limit: 2000 }, display(1, 40, 40), i18n)).toBeUndefined()
  })

  test("a slice that reaches the end of the file still says where it started", () => {
    expect(readRange({ filePath: "a.ts", offset: 400 }, display(400, 517, 517), i18n)).toBe("400–517")
  })

  test("a call still in flight goes on the arguments it was given", () => {
    expect(readRange({ filePath: "a.ts", offset: 120, limit: 160 }, undefined, i18n)).toBe("120–279")
    expect(readRange({ filePath: "a.ts", limit: 2000 }, undefined, i18n)).toBe("1–2000")
    expect(readRange({ filePath: "a.ts", offset: 120 }, undefined, i18n)).toBe('ui.tool.read.fromLine({"start":120})')
    expect(readRange({ filePath: "a.ts" }, undefined, i18n)).toBeUndefined()
  })
})

describe("readSubtitle", () => {
  test("the file alone when nothing narrowed the read", () => {
    expect(readSubtitle("processor.ts", [undefined])).toBe("processor.ts")
    expect(readSubtitle("processor.ts", [])).toBe("processor.ts")
  })

  test("every slice a collapsed run of reads took", () => {
    expect(readSubtitle("processor.ts", ["120–279", "278–517"])).toBe("processor.ts (120–279, 278–517)")
    expect(readSubtitle("processor.ts", ["120–279", undefined])).toBe("processor.ts (120–279)")
  })

  test("no file is no subtitle", () => {
    expect(readSubtitle(undefined, ["120–279"])).toBe("")
    expect(readSubtitle("  ", ["120–279"])).toBe("")
  })
})
