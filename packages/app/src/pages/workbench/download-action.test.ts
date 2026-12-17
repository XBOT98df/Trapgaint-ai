import { describe, expect, test } from "bun:test"
import { downloadAction } from "./download-action"

const directory = "/data/user/10/ai.trapgaint.mobile/files/Projects"
const metadata = { filepath: directory + "/Notes/Ch 1.pdf", bytes: 414, mime: "application/pdf" }

describe("Save on Android", () => {
  test("offers a user-selected copy of a completed local download", () => {
    expect(downloadAction(directory, metadata)).toEqual({ ...metadata, type: "download", title: "Notes/Ch 1.pdf" })
  })
  test("never offers local export for a remote server or a private path", () => {
    expect(downloadAction(undefined, metadata)).toBeUndefined()
    for (const name of ["/", "Backup/x", "/.config/x", "/../secret", "/a//b", "/bad\\name", "/name\u202efile"]) {
      expect(downloadAction(directory, { ...metadata, filepath: directory + name })).toBeUndefined()
    }
  })
  test("requires a bounded, nonzero byte count and file metadata", () => {
    for (const bytes of [0, -1, 1.5, "5", NaN, undefined, 32 * 1024 * 1024 + 1]) {
      expect(downloadAction(directory, { ...metadata, bytes })).toBeUndefined()
    }
    expect(downloadAction(directory, { ...metadata, mime: null })).toBeUndefined()
    expect(downloadAction(directory, {})).toBeUndefined()
  })
})
