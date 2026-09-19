/**
 * The local servers this session started, read out of its own transcript.
 *
 * Every shell tool call in the session carries the text its command printed, so the
 * addresses are already in the store — no probing, no port scan. Detection itself lives
 * in `preview-server`; this only walks the store and keeps the result stable enough to
 * hand to a memo.
 */
import { createMemo, type Accessor } from "solid-js"
import { useSync } from "@/context/sync"
import { useSDK } from "@/context/sdk"
import {
  collectPreviewServers,
  previewSourceFromPart,
  type PreviewServer,
  type PreviewServerSource,
  type PreviewSourcePart,
} from "./preview-server"

const empty: PreviewServer[] = []

/* Fresh objects every scan, so identity comparison would rerender on every streamed
   chunk of unrelated output. */
const sameServers = (a: PreviewServer[], b: PreviewServer[]) =>
  a === b || (a.length === b.length && a.every((server, index) => server.url === b[index]!.url))

export function createPreviewServers(sessionID: Accessor<string | undefined>): Accessor<PreviewServer[]> {
  const sync = useSync()
  const sdk = useSDK()

  /* The app's own server is reachable on localhost too; framing it would nest the app
     inside itself. */
  const exclude = createMemo(() => {
    const own = [sdk().url, typeof window === "undefined" ? undefined : window.location.origin]
    return own.filter((value): value is string => typeof value === "string" && value.length > 0)
  })

  return createMemo(
    () => {
      const id = sessionID()
      if (!id) return empty
      const data = sync().data
      const messages = data.message[id]
      if (!messages?.length) return empty

      const sources: PreviewServerSource[] = []
      for (const message of messages) {
        for (const part of data.part[message.id] ?? []) {
          const source = previewSourceFromPart(part as PreviewSourcePart)
          if (source) sources.push(source)
        }
      }
      if (!sources.length) return empty
      return collectPreviewServers(sources, { exclude: exclude() })
    },
    empty,
    { equals: sameServers },
  )
}
