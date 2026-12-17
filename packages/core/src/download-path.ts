import path from "node:path"
import { Effect } from "effect"
import type { FSUtil } from "./fs-util"

// Validate the original components before path.resolve can discard an ambiguous name.
export function downloadPathError(input: string, platform = process.platform) {
  const value = platform === "win32" ? input.replaceAll("\\", "/") : input
  if (!value.trim() || value.includes("\0") || /(?:^|\/)\.{0,2}$/.test(value)) {
    return "Choose a destination path ending in a file name."
  }
  if (platform !== "win32") return
  if (value.startsWith("/") || /^[a-z]:(?!\/)/i.test(value)) {
    return "Choose a relative file path or a full local Windows drive path."
  }
  const parts = value.replace(/^[a-z]:\//i, "").split("/")
  for (const part of parts) {
    if (part === "." || part === "..") continue
    if (/[<>:"|?*\x00-\x1f]|[. ]$/.test(part)) {
      return "Choose a valid Windows file name without stream names, reserved characters or trailing dots or spaces."
    }
    if (/^(?:CON|PRN|AUX|NUL|CLOCK\$|CONIN\$|CONOUT\$|(?:COM|LPT)[0-9¹²³]) *(?:\.|$)/i.test(part)) {
      return "Choose a different path. This one contains a reserved Windows device name."
    }
  }
}

// Android's DeviceActions accepts only visible files inside its private Projects tree.
export function canExportDownload(filepath: string, state: string | undefined) {
  return (
    !!state && filepath.startsWith(path.posix.join(state, "Projects") + "/") && !/\/\.|[\\\p{Cc}\p{Cf}]/u.test(filepath)
  )
}

export const saveDownload = Effect.fn("saveDownload")(function* (
  fs: FSUtil.Interface,
  filepath: string,
  bytes: Uint8Array,
) {
  const directory = path.dirname(filepath)
  yield* fs.ensureDir(directory)
  const temporary = yield* fs.makeTempFileScoped({ directory, prefix: ".download-" })
  yield* fs.writeFile(temporary, bytes)
  if (Number((yield* fs.stat(temporary)).size) !== bytes.byteLength) {
    return yield* Effect.fail(new Error("Incomplete file write"))
  }

  // FAT and other removable file systems can reject hard links. Exclusive creation
  // still gives any concurrent creator priority, including on the fallback path.
  yield* fs.link(temporary, filepath).pipe(
    Effect.catchIf(
      (error) => {
        const cause = error.reason.cause
        return (
          error.reason._tag === "Unknown" &&
          !!cause &&
          typeof cause === "object" &&
          "code" in cause &&
          ["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EPERM", "EINVAL"].includes(String(cause.code))
        )
      },
      () => fs.writeFile(filepath, bytes, { flag: "wx" }),
    ),
    Effect.catchReason("PlatformError", "AlreadyExists", () =>
      Effect.fail(new Error("Destination already exists. Choose a new file path.")),
    ),
  )
  const saved = yield* fs.stat(filepath)
  if (saved.type !== "File" || Number(saved.size) !== bytes.byteLength) {
    return yield* Effect.fail(new Error("Could not verify the saved file"))
  }
})
