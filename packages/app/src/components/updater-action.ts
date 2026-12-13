import { createEffect, createMemo, on, onCleanup } from "solid-js"
import type { UpdaterState } from "@/updater"
import { usePlatform } from "@/context/platform"
import { useLanguage } from "@/context/language"
import { dismissToast, showToast } from "@/utils/toast"

export function updaterAction(state: UpdaterState | undefined, android = false) {
  if (!state) return { label: "settings.updates.action.checkNow" as const }
  switch (state.status) {
    case "checking":
      return { label: "settings.updates.action.checking" as const }
    case "available":
      return { label: "settings.updates.action.download" as const, run: "install" as const }
    case "downloading":
      return { label: "settings.updates.action.downloading" as const }
    case "ready":
      if (android) return { label: "settings.updates.action.install" as const, run: "install" as const }
      return { label: "toast.update.action.installRestart" as const, run: "install" as const }
    case "installing":
      return { label: "settings.updates.action.installing" as const }
    case "disabled":
      return { label: "settings.updates.action.checkNow" as const }
    default:
      return { label: "settings.updates.action.checkNow" as const, run: "check" as const }
  }
}

export function updaterError(code: string) {
  switch (code) {
    case "DOWNLOAD_FAILED":
      return "settings.updates.error.download"
    case "VERIFY_FAILED":
      return "settings.updates.error.verify"
    case "INSTALL_FAILED":
      return "settings.updates.error.install"
    case "PERMISSION_REQUIRED":
      return "settings.updates.error.permission"
    default:
      return "desktop.updater.dialog.checkFailed.message"
  }
}

export function useUpdaterAction() {
  const platform = usePlatform()
  const language = useLanguage()
  const updater = platform.updater
  const action = createMemo(() => updaterAction(updater?.state(), platform.os === "android"))
  const description = createMemo(() => {
    const state = updater?.state()
    const version = platform.version
    if (state?.status === "error") return language.t(updaterError(state.message))
    if (state?.status === "available") return language.t("settings.updates.available", { version: state.version })
    if (state?.status === "ready") return language.t("settings.updates.ready", { version: state.version })
    if (state?.status === "downloading" && state.percent !== undefined) {
      return language.t("settings.updates.progress", { version: state.version, percent: Math.floor(state.percent) })
    }
    if (!version) return language.t("settings.updates.row.check.description")
    return language.t(state?.status === "up-to-date" ? "settings.updates.latest" : "settings.updates.current", {
      version,
    })
  })

  async function execute() {
    const run = action().run
    if (!updater || !run) return
    const result = await (run === "install" ? updater.install().then(updater.state) : updater.check()).catch(
      (error) => ({
        status: "error" as const,
        message:
          error instanceof Error && error.message === "PERMISSION_REQUIRED"
            ? error.message
            : run === "install"
              ? "INSTALL_FAILED"
              : "CHECK_FAILED",
      }),
    )
    if (result.status === "error") return language.t(updaterError(result.message))
    if (result.status === "up-to-date") {
      showToast({
        variant: "success",
        icon: "circle-check",
        title: language.t("settings.updates.toast.latest.title"),
        description: language.t("settings.updates.toast.latest.description", { version: platform.version ?? "" }),
      })
    }
  }

  async function run() {
    const error = await execute()
    if (!error) return
    const retry = platform.os === "android" && updater?.state().status === "ready"
    showToast({
      variant: "error",
      title: language.t("common.requestFailed"),
      description: error,
      actions: retry ? [{ label: language.t("settings.updates.action.install"), onClick: run }] : undefined,
    })
  }

  return { action, description, execute, run }
}

export function UpdateNotice() {
  const language = useLanguage()
  const platform = usePlatform()
  const updater = useUpdaterAction()
  // Rechecks and returning from Android's installer must not repeat a dismissed offer.
  const offer = createMemo(() => {
    const state = platform.updater?.state()
    if (state?.status === "available" || state?.status === "ready") return state.status + ":" + state.version
  })
  let shown: string | undefined
  createEffect(
    on(offer, (key) => {
      if (!key || key === shown) return
      // An automatic check can finish before the toast region has subscribed on first paint.
      let toast: number | undefined
      const frame = requestAnimationFrame(() => {
        if (offer() !== key) return
        shown = key
        toast = showToast({
          persistent: true,
          icon: "download",
          title: language.t(
            platform.updater?.state().status === "ready" ? "desktop.updater.dialog.ready.title" : "toast.update.title",
          ),
          description: updater.description(),
          actions: [
            {
              label: language.t(updater.action().label),
              onClick: async () => {
                if (offer() !== key) return
                const pending = updater.run()
                if (platform.updater?.state().status !== "downloading") return pending
                const progress = showToast({
                  variant: "loading",
                  title: language.t("settings.updates.action.downloading"),
                })
                await pending.finally(() => dismissToast(progress))
              },
            },
            { label: language.t("toast.update.action.notYet"), onClick: "dismiss" },
          ],
        })
      })
      onCleanup(() => {
        cancelAnimationFrame(frame)
        if (toast !== undefined) dismissToast(toast)
      })
    }),
  )
  return null
}
