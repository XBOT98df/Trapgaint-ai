import { app } from "electron"

type Channel = "dev" | "beta" | "prod"
const raw = import.meta.env.TRAPGAINT_CHANNEL
export const CHANNEL: Channel = raw === "dev" || raw === "beta" || raw === "prod" ? raw : "dev"

// The production feed ships Apple silicon and Windows x64 installers only.
const supported =
  CHANNEL !== "prod" ||
  (process.platform === "darwin"
    ? process.arch === "arm64" || app.runningUnderARM64Translation
    : process.platform !== "win32" || process.arch === "x64")

export const UPDATER_ENABLED = app.isPackaged && CHANNEL !== "dev" && supported
