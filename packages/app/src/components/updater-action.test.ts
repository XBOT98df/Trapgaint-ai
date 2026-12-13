import { describe, expect, test } from "bun:test"
import { updaterAction, updaterError } from "./updater-action"

describe("updaterAction", () => {
  test("disables update actions when the platform has no updater", () => {
    expect(updaterAction(undefined)).toEqual({ label: "settings.updates.action.checkNow" })
  })

  test("offers a download before installation and leaves confirmation to Android", () => {
    expect(updaterAction({ status: "available", version: "2.0.0" })).toEqual({
      label: "settings.updates.action.download",
      run: "install",
    })
    expect(updaterAction({ status: "ready", version: "2.0.0" }, true)).toEqual({
      label: "settings.updates.action.install",
      run: "install",
    })
    expect(updaterAction({ status: "error", message: "CHECK_FAILED" }).run).toBe("check")
    expect(updaterAction({ status: "disabled" }).run).toBeUndefined()
  })

  test("maps native errors to user-facing messages without showing raw exceptions", () => {
    expect(updaterError("PERMISSION_REQUIRED")).toBe("settings.updates.error.permission")
    expect(updaterError("VERIFY_FAILED")).toBe("settings.updates.error.verify")
    expect(updaterError("DOWNLOAD_FAILED")).toBe("settings.updates.error.download")
    expect(updaterError("INSTALL_FAILED")).toBe("settings.updates.error.install")
    expect(updaterError("unexpected error")).toBe("desktop.updater.dialog.checkFailed.message")
  })

  test("projects updater transitions into one settings action", () => {
    expect(updaterAction({ status: "idle" })).toEqual({
      label: "settings.updates.action.checkNow",
      run: "check",
    })
    expect(updaterAction({ status: "checking" })).toEqual({ label: "settings.updates.action.checking" })
    expect(updaterAction({ status: "downloading", version: "2.0.0" })).toEqual({
      label: "settings.updates.action.downloading",
    })
    expect(updaterAction({ status: "ready", version: "2.0.0" })).toEqual({
      label: "toast.update.action.installRestart",
      run: "install",
    })
    expect(updaterAction({ status: "installing", version: "2.0.0" })).toEqual({
      label: "settings.updates.action.installing",
    })
  })
})
