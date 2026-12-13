import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { desktopRelease } from "./updater-feed"

const file = (url: string) => ({ url, size: 20, sha512: createHash("sha512").update(url).digest("base64") })
const mac = {
  tag: "v1.2.3",
  version: "1.2.3",
  files: [file("trapgaint-desktop-mac-arm64.zip"), file("trapgaint-desktop-mac-arm64.dmg")],
}
const windows = { ...mac, files: [file("trapgaint-desktop-win-x64.exe")] }

describe("GitHub desktop releases", () => {
  test("uses the tag and platform installer from the public update repository", () => {
    expect(desktopRelease(mac, "darwin")).toBe(
      "https://github.com/XBOT98df/Trapgaint-updates/releases/download/v1.2.3/trapgaint-desktop-mac-arm64.dmg",
    )
    expect(desktopRelease(windows, "win32")).toBe(
      "https://github.com/XBOT98df/Trapgaint-updates/releases/download/v1.2.3/trapgaint-desktop-win-x64.exe",
    )
  })

  test("rejects mismatched, unstable, and malformed tags", () => {
    expect(desktopRelease({ ...mac, tag: "v1.3.0" }, "darwin")).toBeUndefined()
    for (const version of ["1.2.3-beta.1", "1.2.3/other", "01.0.0", "1.2.3?redirect", "1.2"]) {
      expect(desktopRelease({ ...mac, version, tag: "v" + version }, "darwin")).toBeUndefined()
    }
  })

  test("rejects unexpected installer names, missing files and malformed metadata", () => {
    expect(desktopRelease(windows, "darwin")).toBeUndefined()
    expect(desktopRelease(mac, "win32")).toBeUndefined()
    for (const files of [
      [mac.files[0]],
      [mac.files[0], mac.files[0]],
      [mac.files[0], file("https://example.com/trapgaint-desktop-mac-arm64.dmg")],
      [mac.files[0], { ...mac.files[1], size: -1 }],
      [mac.files[0], { ...mac.files[1], sha512: "" }],
    ]) {
      expect(desktopRelease({ ...mac, files }, "darwin")).toBeUndefined()
    }
    const web = { ...windows, packages: { x64: { path: "custom.nsis.7z" } } }
    expect(desktopRelease(web, "win32")).toBeUndefined()
  })
})
