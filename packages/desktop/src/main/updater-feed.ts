export const githubUpdates = {
  provider: "github",
  owner: "XBOT98df",
  repo: "Trapgaint-updates",
} as const

const macZip = "trapgaint-desktop-mac-arm64.zip"
const macDmg = "trapgaint-desktop-mac-arm64.dmg"
const windowsExe = "trapgaint-desktop-win-x64.exe"

// The GitHub provider adds the actual release tag alongside the parsed YAML.
// Check it before offering a download or handing any files to the installer.
export function desktopRelease(
  info: { version: string; tag?: unknown; files: { url: string; sha512: string; size?: number }[] },
  platform: "darwin" | "win32",
) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(info.version) || info.tag !== `v${info.version}`) return
  const expected = platform === "darwin" ? [macZip, macDmg] : [windowsExe]
  if (!Array.isArray(info.files) || info.files.length !== expected.length || "packages" in info) return
  for (const name of expected) {
    const file = info.files.find((entry) => entry?.url === name)
    if (!file || !file.size || !Number.isSafeInteger(file.size) || file.size <= 0) return
    if (typeof file.sha512 !== "string" || !/^[A-Za-z0-9+/]{86}==$/.test(file.sha512)) return
  }
  const installer = platform === "darwin" ? macDmg : windowsExe
  return `https://github.com/${githubUpdates.owner}/${githubUpdates.repo}/releases/download/${info.tag}/${installer}`
}
