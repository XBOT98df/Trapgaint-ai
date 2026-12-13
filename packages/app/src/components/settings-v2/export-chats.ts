import type { ServerSDK } from "@/context/server-sdk"
import { listAllSessions } from "@/utils/session"
import { fetchSessionExport } from "@/utils/session-export"

export async function chatData(server: ServerSDK, sessionID: string, directory?: string, signal?: AbortSignal) {
  if ((await server.protocol) === "v1") {
    const client = server.createClient({ directory, signal, throwOnError: true })
    return fetchSessionExport({ sessionID, client })
  }
  const [info, page] = await Promise.all([
    server.api.session.get({ sessionID }, { signal }),
    server.api.message.list({ sessionID, order: "asc", limit: 100 }, { signal }),
  ])
  const messages = [...page.data]
  let cursor = page.cursor.next
  while (cursor) {
    const next = await server.api.message.list({ sessionID, cursor, limit: 100 }, { signal })
    messages.push(...next.data)
    cursor = next.cursor.next
  }
  return { info, messages }
}

export async function exportChats(
  server: ServerSDK,
  signal: AbortSignal,
  progress: (current: number, total: number) => void,
) {
  const sessions =
    (await server.protocol) === "v1"
      ? await legacySessions(server, signal)
      : await listAllSessions({ list: (input) => server.api.session.list(input, { signal }) }, { order: "desc" })
  const chunks: BlobPart[] = ['{"chats":[']
  for (const [index, session] of sessions.entries()) {
    signal.throwIfAborted()
    progress(index + 1, sessions.length)
    const data = await chatData(server, session.id, session.directory, signal)
    if (index) chunks.push(",")
    chunks.push(new Blob([JSON.stringify(data)]))
  }
  chunks.push("]}")
  return new Blob(chunks, { type: "application/json" })
}

async function legacySessions(server: ServerSDK, signal: AbortSignal) {
  // The legacy cursor contains only a timestamp. Growing the metadata window
  // keeps chats with the same modification time on both sides of a page boundary.
  for (let limit = 256; ; limit *= 2) {
    const result = await server.client.experimental.session.list(
      { archived: true, limit },
      { throwOnError: true, signal },
    )
    if (result.data.length < limit) return result.data
  }
}
