import { randomUUID } from "node:crypto"
import { open } from "node:fs/promises"
import { extname } from "node:path"
import { nativeT } from "./native-translations"

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".avif",
  ".heic",
  ".heif",
  ".tif",
  ".tiff",
  ".svg",
  ".ico",
])

export function isImageAttachment(file: { path?: string; name?: string }) {
  const target = file.path ?? file.name
  if (!target) return false
  return IMAGE_EXTENSIONS.has(extname(target).toLowerCase())
}

export function createPickedFileAuthorizations(
  read: (path: string, maxBytes: number) => Promise<ArrayBuffer> = readAttachment,
  budget = MAX_ATTACHMENT_BYTES,
) {
  const selections = new Map<string, { sender: number; paths: Set<string>; remaining: number }>()

  return {
    add(sender: number, paths: string[]) {
      const token = randomUUID()
      selections.set(token, { sender, paths: new Set(paths), remaining: budget })
      return token
    },
    async read(sender: number, token: string, path: string) {
      const selection = selections.get(token)
      if (selection?.sender !== sender || !selection.paths.delete(path))
        throw new Error(nativeT("desktop.picker.error.notSelected"))
      const image = isImageAttachment({ path })
      const bytes = await read(path, image ? Number.POSITIVE_INFINITY : selection.remaining)
      if (!image) selection.remaining -= bytes.byteLength
      if (selection.paths.size === 0) selections.delete(token)
      return bytes
    },
    release(sender: number, token: string) {
      if (selections.get(token)?.sender === sender) selections.delete(token)
    },
  }
}

export function assertAttachmentBudget(files: { size: number; path?: string; name?: string }[]) {
  const total = files.reduce((sum, file) => (isImageAttachment(file) ? sum : sum + file.size), 0)
  if (total <= MAX_ATTACHMENT_BYTES) return
  throw new Error(nativeT("desktop.picker.error.sizeLimit", { limit: MAX_ATTACHMENT_BYTES / 1024 / 1024 }))
}

export async function readAttachment(filePath: string, maxBytes?: number) {
  const limit = maxBytes ?? (isImageAttachment({ path: filePath }) ? Number.POSITIVE_INFINITY : MAX_ATTACHMENT_BYTES)
  const file = await open(filePath, "r")
  try {
    const info = await file.stat()
    if (info.size > limit)
      throw new Error(nativeT("desktop.picker.error.sizeLimit", { limit: MAX_ATTACHMENT_BYTES / 1024 / 1024 }))
    const bytes = Buffer.allocUnsafe(info.size)
    let offset = 0
    while (offset < info.size) {
      const result = await file.read(bytes, offset, info.size - offset, offset)
      if (result.bytesRead === 0) break
      offset += result.bytesRead
    }
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + offset) as ArrayBuffer
  } finally {
    await file.close()
  }
}
