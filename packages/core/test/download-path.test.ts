import { describe, expect, test } from "bun:test"
import path from "node:path"
import { Effect, PlatformError } from "effect"
import { canExportDownload, downloadPathError, saveDownload } from "@trapgaint-ai/core/download-path"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { testEffect } from "./lib/effect"

describe("download paths", () => {
  test("rejects directories, empty names and embedded NULs before resolution", () => {
    for (const input of ["", "  ", ".", "../", "notes/..", "notes/.", "notes/", "a\0b"]) {
      expect(downloadPathError(input, "linux")).toBeDefined()
      expect(downloadPathError(input, "win32")).toBeDefined()
    }
  })

  test("rejects Windows devices, alternate streams, namespaces and ambiguous drive paths", () => {
    for (const input of [
      "NUL",
      "CoN.txt",
      "CON .pdf",
      "AUX/../file",
      "PRN/a",
      "CONIN$",
      "conout$.log",
      "LPT9.doc",
      "com¹.csv",
      "C:\\archive.zip:stream",
      "D:/notes/file::$DATA",
      "notes:other/ok",
      "a.txt.",
      "space /book",
      "book ",
      "a?b.txt",
      "bad*name",
      "a\tb",
      "a\\.",
      "a\\..",
      "a\\",
      "C:book.pdf",
      "C:",
      "\\book.pdf",
      "\\\\.\\PhysicalDrive0",
      "\\\\?\\C:\\notes.pdf",
      "//server/share/notes.pdf",
    ])
      expect(downloadPathError(input, "win32")).toBeDefined()
  })

  test("accepts relative names and local drives without imposing Windows naming rules on POSIX", () => {
    for (const input of ["./notes.pdf", "my notes/COM10.pdf", "D:\\参考\\一.pdf", "c:/a/../auxiliary.bin", ".draft"]) {
      expect(downloadPathError(input, "win32")).toBeUndefined()
    }
    for (const input of ["/tmp/notes:today.pdf", "CON.txt", "a\\b", "AUX/notes."]) {
      expect(downloadPathError(input, "darwin")).toBeUndefined()
    }
  })

  test("limits the Android Save hint to visible files in the private Projects tree", () => {
    expect(canExportDownload("/files/Projects/study notes/一.pdf", "/files")).toBe(true)
    expect(canExportDownload("/files/Projects/book.pdf", undefined)).toBe(false)
    for (const file of [
      "Projects2/book.pdf",
      "other/book.pdf",
      "Projects/.config/file",
      "Projects/.env",
      "Projects/../private",
      "Projects/book\\name",
      "Projects/book\u202e.txt",
      "Projects/book\nname",
    ])
      expect(canExportDownload("/files/" + file, "/files")).toBe(false)
  })
})

const it = testEffect(LayerNode.compile(FSUtil.node))
const bytes = Uint8Array.of(0, 128, 255)

function linkFailure(code: string) {
  return Effect.fail(
    PlatformError.systemError({
      _tag: code === "EACCES" ? "PermissionDenied" : "Unknown",
      module: "FileSystem",
      method: "link",
      cause: Object.assign(new Error(code), { code }),
    }),
  )
}

describe("saving downloads", () => {
  it.effect("allows only the first complete file to claim a destination", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const directory = yield* fs.makeTempDirectoryScoped()
      const filepath = path.join(directory, "a.bin")
      yield* saveDownload(fs, filepath, bytes).pipe(Effect.scoped)
      const error = yield* saveDownload(fs, filepath, Uint8Array.of(1)).pipe(Effect.scoped, Effect.flip)
      expect(error.message).toContain("Destination already exists")
      expect(Array.from(yield* fs.readFile(filepath))).toEqual(Array.from(bytes))
      expect(yield* fs.readDirectory(directory)).toEqual(["a.bin"])
    }),
  )

  it.effect("writes all bytes when hard links are unsupported and removes the staging file", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const directory = yield* fs.makeTempDirectoryScoped()
      for (const code of ["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EPERM", "EINVAL"]) {
        const filepath = path.join(directory, code, "a.bin")
        yield* saveDownload({ ...fs, link: () => linkFailure(code) }, filepath, bytes).pipe(Effect.scoped)
        expect(Array.from(yield* fs.readFile(filepath))).toEqual(Array.from(bytes))
        expect(yield* fs.readDirectory(path.dirname(filepath))).toEqual(["a.bin"])
      }
    }),
  )

  it.effect("preserves the file created by another writer before the exclusive fallback", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const directory = yield* fs.makeTempDirectoryScoped()
      const filepath = path.join(directory, "a.bin")
      const link = () => fs.writeFileString(filepath, "first").pipe(Effect.andThen(linkFailure("ENOTSUP")))
      const error = yield* saveDownload({ ...fs, link }, filepath, bytes).pipe(Effect.scoped, Effect.flip)
      expect(error.message).toContain("Destination already exists")
      expect(yield* fs.readFileString(filepath)).toBe("first")
      expect(yield* fs.readDirectory(directory)).toEqual(["a.bin"])
    }),
  )

  it.effect("propagates access failures without a second write attempt", () =>
    Effect.gen(function* () {
      const fs = yield* FSUtil.Service
      const directory = yield* fs.makeTempDirectoryScoped()
      const error = yield* saveDownload(
        { ...fs, link: () => linkFailure("EACCES") },
        path.join(directory, "a.bin"),
        bytes,
      ).pipe(Effect.scoped, Effect.flip)
      expect(error).toMatchObject({ reason: { _tag: "PermissionDenied" } })
      expect(yield* fs.readDirectory(directory)).toEqual([])
    }),
  )
})
