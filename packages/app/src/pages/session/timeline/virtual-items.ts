import { type Accessor, createMemo } from "solid-js"
import { TimelineRow } from "./timeline-row"

export function createVirtualItemKey(rows: Accessor<TimelineRow.TimelineRow[]>) {
  // Measurements depend on the key function's identity. Invalidate it for a
  // same-length replacement (e.g. Thinking → reply), but keep it across tokens.
  const keys = createMemo(() => rows().map(TimelineRow.key), undefined, {
    equals: (prev, next) => prev.length === next.length && prev.every((key, index) => key === next[index]),
  })
  return createMemo(() => {
    const current = keys()
    return (index: number) => current[index] ?? `removed:${index}`
  })
}

export function filterVirtualIndexes(indexes: number[], count: number) {
  return indexes.filter((index) => index >= 0 && index < count)
}
