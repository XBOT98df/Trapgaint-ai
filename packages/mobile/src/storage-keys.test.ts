import { describe, expect, test } from "bun:test"
import { keysInStore, scopedKey, storagePrefix } from "./storage-keys"

describe("storage keys", () => {
  test("namespaces a key by its store", () => {
    expect(scopedKey("default.dat", "language")).toBe("trapgaint/default.dat/language")
    expect(scopedKey("trapgaint.global.dat", "language")).toBe("trapgaint/trapgaint.global.dat/language")
  })

  test("keeps stores apart even when a name contains the separator", () => {
    expect(storagePrefix("a/b")).toBe("trapgaint/a%2Fb/")
    expect(scopedKey("a", "b/x")).not.toBe(scopedKey("a/b", "x"))
  })

  test("lists only the keys of the store asked for, unprefixed", () => {
    const all = [
      "trapgaint/default.dat/language",
      "trapgaint/default.dat/theme",
      "trapgaint/trapgaint.global.dat/language",
      "unrelated",
    ]
    expect(keysInStore("default.dat", all)).toEqual(["language", "theme"])
    expect(keysInStore("trapgaint.global.dat", all)).toEqual(["language"])
    expect(keysInStore("missing.dat", all)).toEqual([])
  })
})
