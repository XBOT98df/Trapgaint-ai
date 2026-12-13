import { expect, test } from "bun:test"
import type { SessionMessageInfo } from "@trapgaint-ai/client/promise"
import type { TextPart } from "@trapgaint-ai/sdk/v2"
import { normalizeSessionMessages } from "../../utils/session-message"
import { replySections } from "./reply-text"

test("reads completed text in protocol order and preserves Markdown whitespace", () => {
  const source = {
    id: "reply",
    type: "assistant",
    agent: "build",
    model: { id: "model", providerID: "provider" },
    time: { created: 2, completed: 3 },
    content: [
      { type: "text", text: "First" },
      { type: "reasoning", text: "internal" },
      {
        type: "tool",
        id: "read",
        name: "read",
        state: { status: "completed", input: { path: "notes" }, content: [{ type: "text", text: "tool result" }] },
        time: { created: 2, completed: 3 },
      },
      { type: "text", text: "Cached answer" },
    ],
  } satisfies SessionMessageInfo
  const projected = normalizeSessionMessages("session", [
    { id: "prompt", type: "user", text: "Question", time: { created: 1 } },
    source,
  ])
  const latest = "    preserved code\n"
  expect(
    replySections((projected.parts.get(source.id) ?? []).toReversed(), source, { "reply:text:1": latest }),
  ).toEqual([
    { id: "reply:text:0", text: "First" },
    { id: "reply:text:1", text: latest },
  ])
})

test("legacy replies keep their existing order and hide ignored, synthetic and empty text", () => {
  const text = { id: "first", type: "text", sessionID: "session", messageID: "reply", text: "Body" } satisfies TextPart
  expect(
    replySections([
      { ...text, synthetic: true },
      text,
      { ...text, ignored: true },
      { ...text, text: "  \n" },
      { ...text, id: "second", text: "End" },
    ]),
  ).toEqual([
    { id: "first", text: "Body" },
    { id: "second", text: "End" },
  ])
})
