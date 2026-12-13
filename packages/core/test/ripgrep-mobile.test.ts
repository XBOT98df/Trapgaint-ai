import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Effect } from "effect"
import { mobileSearch } from "@trapgaint-ai/core/ripgrep/mobile"
import { tmpdir } from "./fixture/tmpdir"

const run = Effect.runPromise

describe("embedded Android file search", () => {
  test("honors nested ignore rules and excludes private files and links even with explicit globs", async () => {
    await using tmp = await tmpdir()
    const cwd = path.join(tmp.path, "project")
    await Bun.write(path.join(cwd, ".gitignore"), "*.ts\n!public.ts\nexcluded/\n")
    await Bun.write(path.join(cwd, "src/.ignore"), "!good.ts\nhidden.js\n")
    await Bun.write(path.join(cwd, "src/.rgignore"), "skip.js\n")
    for (const name of [
      ".git/config",
      ".ssh/id",
      ".env.local",
      "keys.pem",
      "node_modules/x.js",
      "excluded/a.js",
      "src/ignored.ts",
      "src/hidden.js",
      "src/skip.js",
      "src/good.ts",
      "public.ts",
      "../outside.txt",
    ]) {
      await Bun.write(path.join(cwd, name), "needle")
    }
    if (process.platform !== "win32") {
      await fs.symlink(tmp.path, path.join(cwd, "loop"))
      await fs.symlink(path.join(tmp.path, "outside.txt"), path.join(cwd, "alias"))
    }
    const files = await run(mobileSearch.glob({ cwd, pattern: "**/*.{ts,js}", hidden: true, follow: true, limit: 10 }))
    expect(files.map((file) => String(file.path)).sort()).toEqual(["public.ts", "src/good.ts"])
    const input = { cwd, pattern: "needle", include: "**/*", limit: 10 }
    const matches = await run(mobileSearch.grepFiles(input))
    expect(matches.map((item) => String(item.path)).sort()).toEqual(["public.ts", "src/good.ts"])
    for (const file of ["../outside.txt", "alias", ".env.local", path.join(tmp.path, "outside.txt")]) {
      expect(await run(mobileSearch.grep({ ...input, file }))).toEqual([])
    }
  })

  test("delivers only the requested number of index entries and honors cancellation", async () => {
    await using tmp = await tmpdir()
    const cwd = tmp.path
    for (const file of [".hidden", "one.txt", "two.txt"]) await Bun.write(path.join(cwd, file), "text")
    const observed: string[] = []
    const input = { cwd, pattern: "*", limit: 1 }
    const files = await run(
      mobileSearch.find({
        ...input,
        onEntry: (item) =>
          Effect.sync(() => {
            observed.push(item.path)
          }),
      }),
    )
    expect(observed).toHaveLength(1)
    expect(observed).toEqual(files.map((entry) => entry.path))
    expect((await run(mobileSearch.find({ ...input, limit: 10 }))).map((file) => String(file.path)).sort()).toEqual([
      "one.txt",
      "two.txt",
    ])
    expect((await run(mobileSearch.find({ ...input, limit: 10, hidden: true }))).length).toBe(3)
    const failure = await run(Effect.flip(mobileSearch.find({ ...input, signal: AbortSignal.abort() })))
    expect(failure._tag).toBe("Ripgrep.Error")
  })

  test("keeps UTF-8 byte offsets, merges context, counts matching lines, and supports multiline", async () => {
    await using tmp = await tmpdir()
    const cwd = tmp.path
    await Bun.write(path.join(cwd, "main.tsx"), "é\n🌿 NeedLE needle\nnext\nneedle\nlast\n")
    await Bun.write(path.join(cwd, "skip.ts"), "needle")
    await Bun.write(path.join(cwd, "text.md"), "needle")
    const input = {
      cwd,
      pattern: "need(le)",
      type: "ts",
      include: ["*.{ts,tsx}", "!skip.ts"],
      caseInsensitive: true,
      limit: 10,
    }
    const rows = await run(mobileSearch.grep({ ...input, before: 1, after: 1 }))
    expect(rows.map((row) => row.line)).toEqual([1, 2, 3, 4, 5])
    expect(rows[1].offset).toBe(3)
    expect(rows[1].submatches).toEqual([
      { text: "NeedLE", start: 5, end: 11 },
      { text: "needle", start: 12, end: 18 },
    ])
    expect((await run(mobileSearch.grepCount(input))).map((row) => row.count)).toEqual([2])
    expect((await run(mobileSearch.grep({ ...input, limit: 1 }))).map((row) => row.line)).toEqual([2])
    const multi = await run(mobileSearch.grep({ ...input, pattern: "needle.next", multiline: true, after: 1 }))
    expect(multi.map((row) => row.line)).toEqual([2, 4])
    expect(multi[0].submatches[0].text).toBe("needle\nnext")
  })

  test("skips binary and oversized content and bounds long previews and submatches", async () => {
    await using tmp = await tmpdir()
    const cwd = tmp.path
    await Bun.write(path.join(cwd, "large"), "x".repeat(1024 * 1024 + 1))
    await Bun.write(path.join(cwd, "binary"), "x\u0000")
    await Bun.write(path.join(cwd, "invalid"), new Uint8Array([120, 255]))
    await Bun.write(path.join(cwd, "text"), "x".repeat(3000))
    const result = await run(mobileSearch.grep({ cwd, pattern: "x", limit: 10 }))
    expect(result).toHaveLength(1)
    expect(result[0].text).toHaveLength(2003)
    expect(result[0].submatches).toHaveLength(100)
  })

  test("reports invalid regexes and interrupts expensive matching", async () => {
    await using tmp = await tmpdir()
    const cwd = tmp.path
    await Bun.write(path.join(cwd, "sample"), "a".repeat(35) + "!")
    const bad = await run(Effect.flip(mobileSearch.grep({ cwd, pattern: "[", limit: 1 })))
    expect(bad._tag).toBe("Ripgrep.InvalidPatternError")
    const slow = await run(Effect.flip(mobileSearch.grep({ cwd, pattern: "^(a+)+$", limit: 1 })))
    expect(slow._tag).toBe("Ripgrep.Error")
    expect(slow.message).toContain("timed out")
  })
})
