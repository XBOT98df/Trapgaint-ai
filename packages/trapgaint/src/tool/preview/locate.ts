import fs from "fs"
import os from "os"
import path from "path"

/**
 * Finds a Chromium to drive.
 *
 * The preview tools speak CDP, so anything Chromium-based works and nothing has
 * to be downloaded at install time. Order matters: an explicit override first,
 * then the browser Playwright already put on disk for this repo's e2e suite
 * (same engine, known-good version, no user profile to disturb), then the
 * system channels.
 */

export const OVERRIDE_ENV = "TRAPGAINT_PREVIEW_BROWSER"

const SYSTEM: Record<string, string[]> = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
  ],
  linux: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/microsoft-edge",
    "/usr/bin/brave-browser",
    "/snap/bin/chromium",
  ],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ],
}

/** Where `playwright install chromium` puts its builds, per platform. */
function playwrightRoot() {
  const home = os.homedir()
  if (process.platform === "darwin") return path.join(home, "Library", "Caches", "ms-playwright")
  if (process.platform === "win32") return path.join(home, "AppData", "Local", "ms-playwright")
  return path.join(home, ".cache", "ms-playwright")
}

function executable(dir: string) {
  if (process.platform === "darwin") {
    return path.join(dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium")
  }
  if (process.platform === "win32") return path.join(dir, "chrome-win", "chrome.exe")
  return path.join(dir, "chrome-linux", "chrome")
}

function runnable(candidate: string) {
  try {
    return fs.statSync(candidate).isFile()
  } catch {
    return false
  }
}

/** Highest build number wins, so a stale download does not shadow a newer one. */
function playwrightCandidates() {
  const root = playwrightRoot()
  let entries: string[]
  try {
    entries = fs.readdirSync(root)
  } catch {
    return []
  }
  const builds = entries
    .filter((entry) => entry.startsWith("chromium-") || entry.startsWith("chromium_headless_shell-"))
    .map((entry) => ({ entry, build: Number(entry.slice(entry.lastIndexOf("-") + 1)) }))
    .filter((item) => Number.isFinite(item.build))
    .sort((a, b) => b.build - a.build)
  return builds.map((item) => executable(path.join(root, item.entry)))
}

export type Found = {
  readonly path: string
  readonly source: "override" | "playwright" | "system"
}

/** Every place we would look, in order — the message on failure and the search share it. */
export function candidates(env: NodeJS.ProcessEnv = process.env): ReadonlyArray<Found> {
  const found: Found[] = []
  const override = env[OVERRIDE_ENV]?.trim()
  if (override) found.push({ path: override, source: "override" })
  for (const item of playwrightCandidates()) found.push({ path: item, source: "playwright" })
  for (const item of SYSTEM[process.platform] ?? []) found.push({ path: item, source: "system" })
  return found
}

export function find(env: NodeJS.ProcessEnv = process.env): Found | undefined {
  for (const candidate of candidates(env)) {
    if (runnable(candidate.path)) return candidate
  }
  return undefined
}

/** Actionable rather than "browser not found": the fix is one of three commands. */
export function missingMessage() {
  return [
    "No Chromium-based browser was found to preview with. Any one of these fixes it:",
    `  - point ${OVERRIDE_ENV} at a Chrome/Chromium/Edge binary`,
    "  - run `bunx playwright install chromium`",
    "  - install Google Chrome",
  ].join("\n")
}

export * as PreviewBrowser from "./locate"
