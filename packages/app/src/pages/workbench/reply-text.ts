import type { SessionMessageInfo } from "@trapgaint-ai/client/promise"
import type { Part } from "@trapgaint-ai/sdk/v2"
import { orderedSessionParts } from "@trapgaint-ai/session-ui/message-part-order"

export function readablePart(part: Part, deltas?: Record<string, string>) {
  if (part.type !== "text" || part.synthetic || part.ignored) return
  const text = deltas?.[part.id] ?? part.text
  if (text.trim()) return text
}

export function replySections(parts: Part[], source?: SessionMessageInfo, deltas?: Record<string, string>) {
  const ordered = source ? orderedSessionParts([source], () => parts)(source.id) : parts
  return ordered.flatMap((part) => {
    const text = readablePart(part, deltas)
    return text ? [{ id: part.id, text }] : []
  })
}
