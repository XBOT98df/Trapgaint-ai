import { afterEach, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { PreviewNudge } from "../../src/tool/preview/nudge"
import { PreviewState } from "../../src/tool/preview/state"
import { Page } from "../../src/tool/preview/page"

/**
 * The post-edit reminder, which is the half of proactive preview that fires at the
 * moment of an edit rather than in the system prompt.
 *
 * Three outcomes, and the silent one matters as much as the other two: a nudge on
 * every edit in a server package teaches the model to skip the line.
 */

/** Enough of a `Preview` for `owned` to return it; the nudge reads only `id`. */
function running(owner: string, name = "web") {
  return PreviewState.add({
    owner,
    name,
    origin: "http://localhost:3000",
    cwd: "/repo",
    page: {} as Page,
    dispose: async () => {},
  })
}

/** A project whose `launch.json` is present, or one where nothing is. */
const withConfig = (present: boolean) => (_path: string) => Effect.succeed(present)

const run = (input: Parameters<typeof PreviewNudge.line>[0]) => Effect.runSync(PreviewNudge.line(input))

const base = {
  enabled: true,
  owner: "ses_nudge",
  directory: "/repo",
  exists: withConfig(true),
}

afterEach(() => {
  PreviewState.reset()
})

describe("previewable", () => {
  test("accepts what a browser parses, case-insensitively", () => {
    for (const file of ["app.tsx", "index.HTML", "main.css", "Card.svelte", "page.vue", "site.scss", "boot.mjs"]) {
      expect(PreviewNudge.previewable(file)).toBe(true)
    }
  })

  test("rejects what it does not", () => {
    for (const file of ["notes.md", "Cargo.toml", "data.json", "book.ipynb", "script.py", "Makefile", "logo.png"]) {
      expect(PreviewNudge.previewable(file)).toBe(false)
    }
  })
})

describe("PreviewNudge.line", () => {
  test("says nothing when the tool suite is not registered", () => {
    expect(run({ ...base, enabled: false, files: ["/repo/src/app.tsx"] })).toBeUndefined()
  })

  test("says nothing about a file no browser would show", () => {
    expect(run({ ...base, files: ["/repo/src/cli.rs", "/repo/README.md"] })).toBeUndefined()
  })

  test("says nothing when the project declares no preview to start", () => {
    expect(run({ ...base, exists: withConfig(false), files: ["/repo/src/app.tsx"] })).toBeUndefined()
  })

  test("asks for a preview when the project has one to start", () => {
    const line = run({ ...base, files: ["/repo/src/app.tsx"] })
    expect(line).toContain("<system-reminder>")
    expect(line).toContain("No preview is running")
    expect(line).toContain("preview_start")
  })

  test("a previewable file anywhere in a batch is enough", () => {
    expect(run({ ...base, files: ["/repo/CHANGELOG.md", "/repo/src/app.css"] })).toContain("No preview is running")
  })

  test("reports the running previews as stale instead, without stat-ing anything", () => {
    running(base.owner)
    running(base.owner, "docs")
    const line = run({
      ...base,
      files: ["/repo/src/app.tsx"],
      exists: () => Effect.die("must not be consulted once a preview is running"),
    })
    expect(line).toContain("A preview is running (p1, p2)")
    expect(line).toContain("preview_console_logs")
  })

  test("another session's preview is not this session's to reload", () => {
    running("ses_other")
    expect(run({ ...base, files: ["/repo/src/app.tsx"] })).toContain("No preview is running")
  })
})
