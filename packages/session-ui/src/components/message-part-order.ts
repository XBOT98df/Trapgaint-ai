import type { SessionMessageInfo } from "@trapgaint-ai/client/promise"
import type { Part } from "@trapgaint-ai/sdk/v2"

export function sessionMessagePartID(messageID: string, type: "text" | "reasoning", ordinal: number) {
  return `${messageID}:${type}:${ordinal}`
}

/** The live cache is sorted by ID for updates. The protocol records the order the model produced the parts. */
export function orderedSessionParts(messages: readonly SessionMessageInfo[], getParts: (messageID: string) => Part[]) {
  const ordered = new Map<string, Part[]>()
  messages.forEach((message) => {
    if (message.type !== "assistant" || !message.content.length) return
    const parts = getParts(message.id)
    if (parts.length < 2) return
    const remaining = new Map(parts.map((part) => [part.id, part]))
    const ordinals = { text: 0, reasoning: 0 }
    const sequence: Part[] = []
    message.content.forEach((item) => {
      const id = item.type === "tool" ? item.id : sessionMessagePartID(message.id, item.type, ordinals[item.type]++)
      const part = remaining.get(id)
      if (!part) return
      sequence.push(part)
      remaining.delete(id)
    })
    // A live part can arrive ahead of the protocol snapshot.
    remaining.forEach((part) => sequence.push(part))
    ordered.set(message.id, sequence)
  })
  return (messageID: string) => ordered.get(messageID) ?? getParts(messageID)
}
