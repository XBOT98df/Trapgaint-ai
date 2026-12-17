// Only the embedded server provides the local Projects directory. The native picker
// rechecks the canonical file and pins it for the duration of the save dialog.
export function downloadAction(directory: string | undefined, metadata: Record<string, unknown>) {
  const filepath = metadata.filepath
  const bytes = metadata.bytes
  const mime = metadata.mime
  if (!directory || typeof filepath !== "string" || !filepath.startsWith(directory + "/")) return
  const title = filepath.slice(directory.length + 1)
  if (title.split("/").some((part) => !part || part.startsWith(".")) || /[\\\p{Cc}\p{Cf}]/u.test(title)) return
  if (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > 32 * 1024 * 1024) return
  if (typeof mime !== "string") return
  return { type: "download" as const, title, filepath, bytes, mime }
}
