import { describe, expect, test } from "bun:test"
import { createAppUpdater, createForegroundCheck, parseAndroidUpdate, type AppUpdatesPlugin } from "./app-updates"

const version = "1.10.0"
const sha256 = "0a".repeat(32)
const apk = {
  name: "trapgaint-android-arm64.apk",
  state: "uploaded",
  size: 32000000,
  digest: "sha256:" + sha256,
  browser_download_url:
    "https://github.com/XBOT98df/Trapgaint-updates/releases/download/v1.10.0/trapgaint-android-arm64.apk",
}
const release = { tag_name: "v" + version, draft: false, prerelease: false, assets: [apk] }

describe("Android GitHub release", () => {
  test("compares versions numerically and passes only verified metadata to the native downloader", () => {
    expect(parseAndroidUpdate(release, "1.9.9")).toEqual({ version, sha256, size: apk.size })
    for (const installed of [version, "1.10.1", "2.0.0"]) expect(parseAndroidUpdate(release, installed)).toBeUndefined()
  })

  test("skips drafts, prereleases, and desktop-only releases", () => {
    for (const data of [{ draft: true }, { prerelease: true }, { assets: [] }, { assets: [{ name: "desktop.exe" }] }]) {
      expect(parseAndroidUpdate({ ...release, ...data }, "1.0.0")).toBeUndefined()
    }
  })

  test("rejects invalid metadata, ambiguous APKs, and URLs outside the tagged release", () => {
    for (const data of [
      null,
      {},
      { ...release, draft: undefined },
      { ...release, assets: [apk, apk] },
      { ...release, assets: [null] },
    ]) {
      expect(() => parseAndroidUpdate(data, "1.0.0")).toThrow("CHECK_FAILED")
    }
    for (const tag_name of ["1.10.0", "v01.10.0", "v2.0", "v3.0.0-beta.1", "v1.10.0/../"]) {
      expect(() => parseAndroidUpdate({ ...release, tag_name, assets: [] }, "1.0.0")).toThrow("CHECK_FAILED")
    }
    for (const data of [
      { digest: undefined },
      { digest: sha256 },
      { digest: "sha256:" + "z".repeat(64) },
      { size: 0 },
      { size: 12.5 },
      { size: 512 * 1024 * 1024 + 1 },
      { state: "new" },
      { browser_download_url: apk.browser_download_url.replace("github.com", "github.com.example.org") },
      { browser_download_url: apk.browser_download_url.replace(version, "1.0.0") },
    ]) {
      expect(() => parseAndroidUpdate({ ...release, assets: [{ ...apk, ...data }] }, "1.0.0")).toThrow("CHECK_FAILED")
    }
  })
})

// Exercise the real controller with only the three native operations and event bridge substituted.
function controller(plugin: Partial<AppUpdatesPlugin> = {}) {
  return createAppUpdater(
    {
      check: async () => ({ release }),
      addListener: async () => ({ remove: async () => {} }),
      download: async () => {},
      install: async () => ({ status: "opened" }),
      ...plugin,
    },
    "1.0.0",
  )
}

describe("Android update actions", () => {
  test("requires separate user actions, suppresses concurrent calls, and removes progress listeners", async () => {
    const calls: unknown[] = []
    let progress: (event: { percent: number }) => void = () => {}
    const updater = controller({
      async check() {
        calls.push("check")
        return { release }
      },
      async addListener(event, listener) {
        calls.push(event)
        progress = listener
        return {
          async remove() {
            calls.push("remove")
          },
        }
      },
      async download(input) {
        calls.push(input)
        for (const percent of [55, 22, NaN, 101, 85.2]) progress({ percent })
        expect(updater.state()).toEqual({ status: "downloading", version, percent: 55 })
      },
      async install(input) {
        calls.push(input)
        return { status: "opened" }
      },
    })
    await updater.install()
    await Promise.all([updater.check(), updater.check()])
    expect(updater.state()).toEqual({ status: "available", version })
    expect(calls).toEqual(["check"])
    const downloading = updater.install()
    expect(updater.state().status).toBe("downloading")
    await Promise.all([downloading, updater.install(), updater.check()])
    progress({ percent: 99 })
    expect(updater.state()).toEqual({ status: "ready", version })
    expect(calls).toEqual(["check", "progress", { version, size: apk.size, sha256 }, "remove"])
    const installing = updater.install()
    expect(updater.state().status).toBe("installing")
    await Promise.all([installing, updater.install(), updater.check()])
    expect(updater.state()).toEqual({ status: "ready", version })
    expect(calls.slice(4)).toEqual([{ version }])
  })

  test("keeps the verified APK ready after a permission denial and allows a retry", async () => {
    let granted = false
    const updater = controller({ install: async () => ({ status: granted ? "opened" : "permission" }) })
    await updater.check()
    await updater.install()
    await expect(updater.install()).rejects.toThrow("PERMISSION_REQUIRED")
    expect(updater.state()).toEqual({ status: "ready", version })
    granted = true
    await updater.install()
    expect(updater.state()).toEqual({ status: "ready", version })
  })

  test("exposes only the relevant localized failure code and permits fresh checks", async () => {
    for (const message of ["CHECK_FAILED", "DOWNLOAD_FAILED", "VERIFY_FAILED", "INSTALL_FAILED"]) {
      const fail = async () => {
        throw Object.assign(new Error("native detail"), { code: message })
      }
      const plugin =
        message === "CHECK_FAILED"
          ? { check: fail }
          : message === "INSTALL_FAILED"
            ? { install: fail }
            : { download: fail }
      const updater = controller(plugin)
      await updater.check()
      await updater.install()
      await updater.install()
      expect(updater.state()).toEqual({ status: "error", message })
      if (message !== "CHECK_FAILED") expect(await updater.check()).toEqual({ status: "available", version })
    }
  })

  test("checks on launch and then at most every six hours on resume, while manual checks remain available", async () => {
    const updater = controller({ check: async () => ({ release: { ...release, assets: [] } }) })
    const resume = createForegroundCheck(updater)
    expect(await resume(0)).toEqual({ status: "up-to-date" })
    expect(resume(100)).toBeUndefined()
    expect(await updater.check()).toEqual({ status: "up-to-date" })
    expect(await resume(6 * 60 * 60 * 1000)).toEqual({ status: "up-to-date" })
  })
})
