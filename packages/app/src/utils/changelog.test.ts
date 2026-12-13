import { describe, expect, test } from "bun:test"
import { loadReleaseHighlights, releaseHistory } from "./changelog"

const releases = Array.from({ length: 9 }, (_, index) => ({
  tag: `v1.0.${9 - index}`,
  title: `TrapGaint 1.0.${9 - index}`,
  published: "2026-12-13T11:20:48Z",
  notes: "First change\nSecond change",
  highlights: [{ source: "desktop", items: [{ title: String(index), description: "Summary" }] }],
}))

describe("release history", () => {
  test("shows every published version in feed order with full notes, independently of the popup limit", () => {
    const history = releaseHistory({ releases })
    expect(history.map((release) => release.tag)).toEqual(releases.map((release) => release.tag))
    expect(history[0]).toEqual({
      tag: "v1.0.9",
      title: "TrapGaint 1.0.9",
      published: "2026-12-13T11:20:48Z",
      notes: "First change\nSecond change",
      prerelease: false,
    })
    expect(loadReleaseHighlights({ releases }, "1.0.9")).toHaveLength(5)
  })

  test("includes previews only in history and keeps stable highlights in the installed range", () => {
    const feed = {
      releases: [releases[0], releases[1], { ...releases[2], prerelease: true }, releases[3], releases[4]],
    }
    expect(releaseHistory(feed)[2].prerelease).toBe(true)
    expect(loadReleaseHighlights(feed, "1.0.8", "v1.0.5").map((item) => item.title)).toEqual(["1", "3"])
  })

  test("keeps legacy desktop highlights readable and skips drafts, malformed entries and invalid dates", () => {
    const history = releaseHistory([
      null,
      { draft: true, tag: "unpublished" },
      { notes: "No version" },
      { tag: "v1.0.0", published: "bad date", highlights: releases[0].highlights },
    ])
    expect(history).toHaveLength(1)
    expect(history[0].title).toBe("v1.0.0")
    expect(history[0].notes).toBe("0\nSummary")
    expect(history[0].published).toBeUndefined()
  })

  test("distinguishes an invalid response from a valid empty feed", () => {
    expect(releaseHistory({ releases: [] })).toEqual([])
    expect(() => releaseHistory({ releases: "unavailable" })).toThrow()
  })
})
