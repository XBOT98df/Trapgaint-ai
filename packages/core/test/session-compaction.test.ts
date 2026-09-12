import { expect, test } from "bun:test"
import { SessionCompaction } from "@trapgaint-ai/core/session/compaction"
import { SessionMessage } from "@trapgaint-ai/core/session/message"
import { Token } from "@trapgaint-ai/core/util/token"
import { DateTime } from "effect"

test("compaction prompt preserves detailed work state and relevant files", () => {
  const prompt = SessionCompaction.buildPrompt({ context: ["conversation history"] })

  expect(prompt).toContain("## User Requests and Corrections")
  expect(prompt).toContain("## Work State\n### Completed")
  expect(prompt).toContain("### Active")
  expect(prompt).toContain("### Blocked")
  expect(prompt).toContain("## Relevant Files")
  expect(prompt).toContain("<conversation-history>\nconversation history\n</conversation-history>")
  expect(prompt).toContain("Do not answer the conversation or continue its work")
})

test("compaction moves an oversized latest message and older context wholly into the summary head", () => {
  const created = DateTime.makeUnsafe(0)
  const latest = `BEGIN-${"x".repeat(200)}-END`
  const selected = SessionCompaction.select(
    [
      {
        seq: 1,
        message: SessionMessage.User.make({
          id: SessionMessage.ID.make("msg_old"),
          type: "user",
          text: "older context",
          files: [],
          agents: [],
          time: { created },
        }),
      },
      {
        seq: 2,
        message: SessionMessage.User.make({
          id: SessionMessage.ID.make("msg_latest"),
          type: "user",
          text: latest,
          files: [],
          agents: [],
          time: { created },
        }),
      },
    ],
    1,
  )

  expect(selected).toEqual({
    head: `[User]: older context\n\n[User]: ${latest}`,
    recent: "",
  })
})

test("compaction moves a single oversized message wholly into the summary head", () => {
  const text = `BEGIN-${"x".repeat(200)}-END`
  const selected = SessionCompaction.select(
    [
      {
        seq: 1,
        message: SessionMessage.User.make({
          id: SessionMessage.ID.make("msg_only"),
          type: "user",
          text,
          files: [],
          agents: [],
          time: { created: DateTime.makeUnsafe(0) },
        }),
      },
    ],
    20,
  )

  expect(selected).toEqual({ head: `[User]: ${text}`, recent: "" })
})

test.each([1, 2, 3])("compaction retains the newest %i whole messages within the keep budget", (count) => {
  const messages = ["older context", "middle context", "latest request"]
  const serialized = messages.map((text) => `[User]: ${text}`)
  const tokens = serialized.slice(-count).reduce((total, text) => total + Token.estimate(text), 0)
  const selected = SessionCompaction.select(
    messages.map((text, index) => ({
      seq: index + 1,
      message: SessionMessage.User.make({
        id: SessionMessage.ID.make(`msg_${index}`),
        type: "user",
        text,
        files: [],
        agents: [],
        time: { created: DateTime.makeUnsafe(0) },
      }),
    })),
    tokens,
  )

  expect(selected).toEqual({
    head: serialized.slice(0, messages.length - count).join("\n\n"),
    recent: serialized.slice(-count).join("\n\n"),
  })
})

test("compaction describes tool media without embedding base64", () => {
  const base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB"
  const serialized = SessionCompaction.serializeToolContent([
    { type: "text", text: "Image read successfully" },
    {
      type: "file",
      uri: `data:image/png;base64,${base64}`,
      mime: "image/png",
      name: "pixel.png",
    },
  ])

  expect(serialized).toBe("Image read successfully\n[Attached image/png: pixel.png]")
  expect(serialized).not.toContain(base64)
})
