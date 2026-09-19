import type { SessionV2Info } from "@trapgaint-ai/sdk/v2/client"
import type { SessionExportData } from "@/utils/session-export"

export const SETTINGS_DATA_PAGE_SIZE = 200
export const SETTINGS_DATA_SCAN_LIMIT = 2_000
export const SETTINGS_DATA_EXPORT_LIMIT = 2_000
const SETTINGS_DATA_EXPORT_BYTES = 100 * 1024 * 1024
export type SettingsDataSession = Pick<SessionV2Info, "id" | "parentID" | "title" | "location" | "time">

export type SettingsDataPage = {
  data: readonly SettingsDataSession[]
  cursor: { next?: string | null }
}

export type SettingsDataList = (
  input: { limit: number; order: "desc"; search?: string; cursor?: string },
  options: { signal: AbortSignal },
) => Promise<SettingsDataPage>

export class SettingsDataLimitError extends Error {}

// Both session endpoints can return a continuation cursor on a short final page.
// Follow that cursor until an empty page rather than guessing from the page size.
export async function loadSettingsDataSessions(input: {
  list: SettingsDataList
  signal: AbortSignal
  search?: string
  cursor?: string
  limit?: number
}) {
  const sessions = new Map<string, SettingsDataSession>()
  const cursors = new Set<string>()
  const limit = input.limit ?? SETTINGS_DATA_SCAN_LIMIT
  let cursor = input.cursor
  for (;;) {
    input.signal.throwIfAborted()
    if (cursor && cursors.has(cursor)) throw new Error("Session pagination did not advance")
    if (cursor) cursors.add(cursor)
    const page = await input.list(
      { limit: Math.min(SETTINGS_DATA_PAGE_SIZE, limit - sessions.size), order: "desc", search: input.search, cursor },
      { signal: input.signal },
    )
    input.signal.throwIfAborted()
    page.data.forEach((session) => sessions.set(session.id, session))
    cursor = page.data.length > 0 ? (page.cursor.next ?? undefined) : undefined
    if (!cursor || sessions.size >= limit) return { sessions: [...sessions.values()], cursor }
  }
}

export async function exportSettingsData(input: {
  sessions: readonly SettingsDataSession[]
  fetch: (session: SettingsDataSession) => Promise<SessionExportData>
  signal: AbortSignal
  onProgress: (completed: number, total: number) => void
}) {
  if (input.sessions.length > SETTINGS_DATA_EXPORT_LIMIT) throw new SettingsDataLimitError()
  const sessions: SessionExportData[] = []
  let bytes = 0
  input.onProgress(0, input.sessions.length)
  for (const session of input.sessions) {
    input.signal.throwIfAborted()
    const data = await input.fetch(session)
    input.signal.throwIfAborted()
    bytes += new TextEncoder().encode(JSON.stringify(data)).byteLength
    if (bytes > SETTINGS_DATA_EXPORT_BYTES) throw new SettingsDataLimitError()
    sessions.push(data)
    input.onProgress(sessions.length, input.sessions.length)
  }
  return { version: 1, exportedAt: new Date().toISOString(), sessions }
}
