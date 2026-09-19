import { describe, expect, test } from "bun:test"
import type { SessionExportData } from "@/utils/session-export"
import {
  exportSettingsData,
  loadSettingsDataSessions,
  SettingsDataLimitError,
  SETTINGS_DATA_EXPORT_LIMIT,
  type SettingsDataSession,
} from "./data-helpers"

const session = (id: string): SettingsDataSession => ({
  id,
  title: id,
  location: { directory: "/project" },
  time: { created: 1, updated: 2, archived: 3 },
})
const exported = (id: string): SessionExportData => ({
  info: {
    id,
    title: id,
    slug: id,
    directory: "/project",
    projectID: "project",
    version: "1",
    time: { created: 1, updated: 2 },
  },
  messages: [],
})

describe("settings data pagination", () => {
  test("follows short pages through an empty final page and de-duplicates sessions", async () => {
    const calls: (string | undefined)[] = []
    const result = await loadSettingsDataSessions({
      signal: new AbortController().signal,
      search: "debug",
      list: async (input) => {
        calls.push(input.cursor)
        expect(input.search).toBe("debug")
        if (!input.cursor) return { data: [session("one")], cursor: { next: "second" } }
        if (input.cursor === "second") return { data: [session("one"), session("two")], cursor: { next: "last" } }
        return { data: [], cursor: { next: "unused" } }
      },
    })
    expect(calls).toEqual([undefined, "second", "last"])
    expect(result.sessions.map((item) => item.id)).toEqual(["one", "two"])
    expect(result.cursor).toBeUndefined()
  })

  test("returns the continuation cursor at the scan limit", async () => {
    const result = await loadSettingsDataSessions({
      signal: new AbortController().signal,
      limit: 2,
      list: async (input) => {
        expect(input.limit).toBe(2)
        return { data: [session("one"), session("two")], cursor: { next: "continue" } }
      },
    })
    expect(result.sessions).toHaveLength(2)
    expect(result.cursor).toBe("continue")
  })

  test("rejects non-advancing cursors rather than looping forever", async () => {
    await expect(
      loadSettingsDataSessions({
        signal: new AbortController().signal,
        list: async () => ({ data: [session("one")], cursor: { next: "same" } }),
      }),
    ).rejects.toThrow("Session pagination did not advance")
  })

  test("cancellation prevents loading another page", async () => {
    const controller = new AbortController()
    let calls = 0
    await expect(
      loadSettingsDataSessions({
        signal: controller.signal,
        list: async () => {
          calls++
          controller.abort()
          return { data: [session("one")], cursor: { next: "continue" } }
        },
      }),
    ).rejects.toThrow()
    expect(calls).toBe(1)
  })
})

describe("settings data export", () => {
  test("collects complete conversations and reports progress", async () => {
    const progress: number[][] = []
    const result = await exportSettingsData({
      sessions: [session("one"), session("two")],
      signal: new AbortController().signal,
      fetch: async (item) => exported(item.id),
      onProgress: (completed, total) => progress.push([completed, total]),
    })
    expect(result.sessions.map((item) => item.info.id)).toEqual(["one", "two"])
    expect(progress).toEqual([
      [0, 2],
      [1, 2],
      [2, 2],
    ])
    expect(result.version).toBe(1)
  })

  test("rejects an incomplete export when a conversation fails", async () => {
    await expect(
      exportSettingsData({
        sessions: [session("one"), session("two")],
        signal: new AbortController().signal,
        fetch: async (item) => {
          if (item.id === "two") throw new Error("Connection failed")
          return exported(item.id)
        },
        onProgress: () => {},
      }),
    ).rejects.toThrow("Connection failed")
  })

  test("rejects an oversized export before fetching messages", async () => {
    let calls = 0
    await expect(
      exportSettingsData({
        sessions: Array.from({ length: SETTINGS_DATA_EXPORT_LIMIT + 1 }, (_, i) => session(String(i))),
        signal: new AbortController().signal,
        fetch: async (item) => {
          calls++
          return exported(item.id)
        },
        onProgress: () => {},
      }),
    ).rejects.toBeInstanceOf(SettingsDataLimitError)
    expect(calls).toBe(0)
  })
})
