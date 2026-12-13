import { describe, expect, mock, test } from "bun:test"
import type { SessionMessageInfo } from "@trapgaint-ai/client/promise"
import type { TextPart } from "@trapgaint-ai/sdk/v2"
import { normalizeSessionMessages } from "@/utils/session-message"

mock.module("@trapgaint-ai/session-ui/message-part", () => ({
  renderable: () => true,
  groupParts: (refs: Array<{ messageID: string; part: { id: string } }>) =>
    refs.map((ref) => ({
      type: "part" as const,
      key: ref.part.id,
      ref: { messageID: ref.messageID, partID: ref.part.id },
    })),
}))

const { Timeline, TimelineRow } = await import("./rows")

describe("current session timeline rows", () => {
  test("presents live parts in protocol order, including reasoning on both sides of a tool", () => {
    const user = { id: "user", type: "user", text: "inspect", time: { created: 1 } } as const
    const assistant = {
      id: "response",
      type: "assistant",
      agent: "build",
      model: { id: "model", providerID: "provider" },
      content: [
        ...Array.from({ length: 9 }, () => ({ type: "reasoning" as const, text: "" })),
        { type: "reasoning", text: "Inspecting the file" },
        {
          type: "tool",
          id: "call_read",
          name: "read",
          state: { status: "completed", input: { path: "notes" }, content: [{ type: "text", text: "Notes" }] },
          time: { created: 3, completed: 4 },
        },
        { type: "reasoning", text: "Reviewing the result" },
        { type: "text", text: "Snapshot answer" },
      ],
      time: { created: 2 },
    } satisfies SessionMessageInfo
    const normalized = normalizeSessionMessages("session", [user, assistant])
    const live = {
      id: "response:text:0",
      messageID: assistant.id,
      sessionID: "session",
      type: "text",
      text: "Latest answer from the stream",
    } satisfies TextPart
    const ahead = { ...live, id: "ahead", text: "Just arrived" }
    const cached = [
      ...(normalized.parts.get(assistant.id) ?? []).filter((part) => part.id !== live.id),
      live,
      ahead,
    ].sort((a, b) => a.id.localeCompare(b.id))
    const project = (source: SessionMessageInfo[]) =>
      Timeline.constructSessionMessageRows(
        source,
        (id) => normalized.messages.find((message) => message.id === id),
        (id) => (id === assistant.id ? cached : (normalized.parts.get(id) ?? [])),
        true,
        "idle",
        true,
        normalized.messages.filter((message) => message.role === "user"),
      )

    const result = project([user, assistant])
    expect(result.rows.flatMap((row) => (row._tag === "AssistantPart" ? [row.group.key] : []))).toEqual([
      "response:reasoning:9",
      "call_read",
      "response:reasoning:10",
      "response:text:0",
      "ahead",
    ])
    expect(result.parts(assistant.id)[3]).toBe(live)
    expect(cached[0]).toBe(ahead)
    expect(project([user, { ...assistant, content: [] }]).parts(assistant.id)).toBe(cached)
  })

  test("derives turns and tagged rows from chronological current messages", () => {
    const source = [
      { id: "msg_1", type: "user", text: "first", time: { created: 1 } },
      {
        id: "msg_2",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ type: "text", text: "answer" }],
        time: { created: 2, completed: 3 },
      },
      { id: "msg_3", type: "user", text: "second", time: { created: 4 } },
      {
        id: "msg_4",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ type: "reasoning", text: "working" }],
        time: { created: 5 },
      },
    ] satisfies SessionMessageInfo[]
    const normalized = normalizeSessionMessages("ses_1", source)
    const messages = new Map(normalized.messages.map((message) => [message.id, message]))

    const result = Timeline.constructSessionMessageRows(
      source,
      (messageID) => messages.get(messageID),
      (messageID) => normalized.parts.get(messageID) ?? [],
      true,
      "busy",
      true,
      normalized.messages.filter((message) => message.role === "user"),
    )

    expect(result.activeMessageID).toBe("msg_3")
    expect(result.rows.map(TimelineRow.key)).toEqual([
      "user-message:msg_1",
      "assistant-part:msg_1:msg_2:text:0",
      "turn-gap:msg_3",
      "user-message:msg_3",
      "assistant-part:msg_3:msg_4:reasoning:0",
    ])
    expect(result.rows.at(-1)).toMatchObject({ _tag: "AssistantPart", liveReasoning: true })
  })

  test("renders a current shell message as a standalone turn", () => {
    const source = [
      {
        id: "msg_shell",
        type: "shell",
        shellID: "shell_1",
        command: "pwd",
        status: "exited",
        exit: 0,
        output: { output: "/repo", cursor: 5, size: 5, truncated: false },
        time: { created: 1, completed: 2 },
      },
    ] satisfies SessionMessageInfo[]
    const normalized = normalizeSessionMessages("ses_1", source)
    const messages = new Map(normalized.messages.map((message) => [message.id, message]))

    const result = Timeline.constructSessionMessageRows(
      source,
      (messageID) => messages.get(messageID),
      (messageID) => normalized.parts.get(messageID) ?? [],
      true,
      "idle",
      true,
      normalized.messages.filter((message) => message.role === "user"),
    )

    expect(result.activeMessageID).toBe("msg_shell")
    expect(result.rows.map(TimelineRow.key)).toEqual([
      "user-message:msg_shell",
      "assistant-part:msg_shell:msg_shell:tool",
    ])
  })

  test("keeps a projected parent missing from the source page before newer turns", () => {
    const source = [
      { id: "msg_user_1", type: "user", text: "first question", time: { created: 1 } },
      {
        id: "msg_assistant_1",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ type: "text", text: "first answer" }],
        time: { created: 2, completed: 3 },
      },
      { id: "msg_user_2", type: "user", text: "second question", time: { created: 4 } },
      {
        id: "msg_assistant_2",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ type: "text", text: "second answer" }],
        time: { created: 5, completed: 6 },
      },
    ] satisfies SessionMessageInfo[]
    const normalized = normalizeSessionMessages("ses_1", source)
    const messages = new Map(normalized.messages.map((message) => [message.id, message]))

    const result = Timeline.constructSessionMessageRows(
      source.slice(1),
      (messageID) => messages.get(messageID),
      (messageID) => normalized.parts.get(messageID) ?? [],
      true,
      "idle",
      true,
      normalized.messages.filter((message) => message.role === "user"),
    )

    expect(result.rows.map(TimelineRow.key)).toEqual([
      "user-message:msg_user_1",
      "assistant-part:msg_user_1:msg_assistant_1:text:0",
      "turn-gap:msg_user_2",
      "user-message:msg_user_2",
      "assistant-part:msg_user_2:msg_assistant_2:text:0",
    ])
  })

  test("renders an optimistic user turn and thinking before the protocol message arrives", () => {
    const source = [
      { id: "msg_z", type: "user", text: "existing", time: { created: 1 } },
    ] satisfies SessionMessageInfo[]
    const normalized = normalizeSessionMessages("ses_1", source)
    const optimistic = {
      id: "msg_a",
      sessionID: "ses_1",
      role: "user" as const,
      time: { created: 2 },
      agent: "build",
      model: { modelID: "model", providerID: "provider" },
    }
    const result = Timeline.constructSessionMessageRows(
      source,
      (messageID) =>
        messageID === optimistic.id ? optimistic : normalized.messages.find((message) => message.id === messageID),
      () => [],
      true,
      "busy",
      true,
      [...normalized.messages.filter((message) => message.role === "user"), optimistic],
    )

    expect(result.activeMessageID).toBe(optimistic.id)
    expect(result.rows.map(TimelineRow.key)).toEqual([
      "user-message:msg_z",
      "turn-gap:msg_a",
      "user-message:msg_a",
      "thinking:msg_a",
    ])
  })

  test("removes a failed assistant error when the turn continues streaming", () => {
    const source = [
      { id: "msg_user", type: "user", text: "recover", time: { created: 1 } },
      {
        id: "msg_failed",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [],
        error: { type: "ProviderError", message: "temporary failure" },
        time: { created: 2, completed: 3 },
      },
      {
        id: "msg_recovery",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ type: "text", text: "streaming again" }],
        time: { created: 4 },
      },
    ] satisfies SessionMessageInfo[]
    const normalized = normalizeSessionMessages("ses_1", source)
    const messages = new Map(normalized.messages.map((message) => [message.id, message]))

    const result = Timeline.constructSessionMessageRows(
      source,
      (messageID) => messages.get(messageID),
      (messageID) => normalized.parts.get(messageID) ?? [],
      true,
      "busy",
      true,
      normalized.messages.filter((message) => message.role === "user"),
    )

    expect(result.rows.map((row) => row._tag)).toEqual(["UserMessage", "AssistantPart"])
  })
})

/* Nothing the rows can see says a compaction is under way. `SessionStatus` is only ever
   idle/retry/busy, and the store's `CompactionPart` — which is what `constructMessageRows` reads —
   carries `auto`/`overflow` and no status, so "it is summarising right now" has to come off the
   shape of the turn. This is the predicate that does it. The divider says
   "Compacting session… · 1m 48s" while it holds and "Session compacted" once it does not, so
   getting it wrong leaves a clock that never stops. */
describe("a compaction divider that is still running", () => {
  const compact = (source: SessionMessageInfo[], status: "idle" | "busy" = "busy") => {
    const normalized = normalizeSessionMessages("ses_1", source)
    const messages = new Map(normalized.messages.map((message) => [message.id, message]))
    const rows = Timeline.constructSessionMessageRows(
      source,
      (messageID) => messages.get(messageID),
      (messageID) => normalized.parts.get(messageID) ?? [],
      true,
      status,
      true,
      normalized.messages.filter((message) => message.role === "user"),
    ).rows
    /* Narrowed by `_tag` and reduced to the two fields under test, rather than a type predicate:
       `TimelineRow` arrives here as a value from the mocked dynamic import, so its namespace is not
       nameable as a type in this file. */
    return rows.flatMap((row) => (row._tag === "TurnDivider" ? [{ label: row.label, pending: row.pending }] : []))
  }

  const summarizing = (completed?: number): SessionMessageInfo[] => [
    { id: "msg_user", type: "user", text: "continue", time: { created: 1 } },
    {
      id: "msg_compaction",
      type: "compaction",
      /* The REST message list does report a status here — it is the one place that does — but the
         normalizer flattens this message into a `CompactionPart`, which has nowhere to put it. Set
         for a valid fixture, unread by anything under test. */
      status: completed === undefined ? "running" : "completed",
      reason: "auto",
      summary: "",
      recent: "",
      time: { created: 2 },
    },
    {
      id: "msg_summary",
      type: "assistant",
      agent: "compaction",
      model: { id: "model", providerID: "provider" },
      content: [{ type: "text", text: "private streamed summary" }],
      time: completed === undefined ? { created: 3 } : { created: 3, completed },
    },
  ]

  test("is pending while the summary message has not finished", () => {
    const dividers = compact(summarizing())

    expect(dividers.map((row) => [row.label, row.pending])).toEqual([["compaction", true]])
  })

  test("does not render the private summary while the compaction model streams", () => {
    const source = summarizing()
    const normalized = normalizeSessionMessages("ses_1", source)
    const messages = new Map(normalized.messages.map((message) => [message.id, message]))
    const rows = Timeline.constructSessionMessageRows(
      source,
      (messageID) => messages.get(messageID),
      (messageID) => normalized.parts.get(messageID) ?? [],
      true,
      "busy",
      true,
      normalized.messages.filter((message) => message.role === "user"),
    ).rows

    expect(rows.map((row) => row._tag)).toEqual(["UserMessage", "TurnDivider"])
  })

  test("is pending before the summary message exists at all", () => {
    /* The runtime writes the user message and its compaction part first, then starts summarising —
       so the gap where nothing is parented to the turn yet is still a compaction in flight. */
    const dividers = compact(summarizing().slice(0, 2))

    expect(dividers.map((row) => row.pending)).toEqual([true])
  })

  test("stops being pending the moment the summary lands", () => {
    const dividers = compact(summarizing(4))

    expect(dividers.map((row) => row.pending)).toEqual([false])
  })

  test("is not pending on an idle session, however the turn looks", () => {
    const dividers = compact(summarizing(), "idle")

    expect(dividers.map((row) => row.pending)).toEqual([false])
  })

  test("is not pending on a turn that is no longer the live one", () => {
    const dividers = compact([...summarizing(), { id: "msg_next", type: "user", text: "after", time: { created: 5 } }])

    expect(dividers.map((row) => row.pending)).toEqual([false])
  })

  test("an interrupted divider is never pending", () => {
    const dividers = compact([
      { id: "msg_user", type: "user", text: "stop", time: { created: 1 } },
      {
        id: "msg_aborted",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ type: "text", text: "partial" }],
        error: { type: "MessageAbortedError", message: "aborted" },
        time: { created: 2, completed: 3 },
      },
      {
        id: "msg_after",
        type: "assistant",
        agent: "build",
        model: { id: "model", providerID: "provider" },
        content: [{ type: "text", text: "resumed" }],
        time: { created: 4 },
      },
    ] satisfies SessionMessageInfo[])

    expect(dividers.map((row) => [row.label, row.pending])).toEqual([["interrupted", false]])
  })
})
