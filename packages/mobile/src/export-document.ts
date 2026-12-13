import { registerPlugin } from "@capacitor/core"

const documents = registerPlugin<{
  begin(): Promise<{ id: string }>
  append(input: { id: string; chunk: string }): Promise<void>
  finish(input: { id: string; filename: string }): Promise<{ saved: boolean }>
  discard(input: { id: string }): Promise<void>
}>("ExportDocument")

export async function saveExportFile(filename: string, file: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const { id } = await documents.begin()
  try {
    // Android's bridge transports JSON. Bound every message, including for multi-session exports.
    const bytes = 192 * 1024
    for (let offset = 0; offset < file.size; offset += bytes) {
      signal?.throwIfAborted()
      const chunk = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onerror = () => reject(reader.error)
        reader.onload = () => {
          const url = String(reader.result)
          resolve(url.slice(url.indexOf(",") + 1))
        }
        reader.readAsDataURL(file.slice(offset, offset + bytes))
      })
      await documents.append({ id, chunk })
    }
    signal?.throwIfAborted()
    return (await documents.finish({ id, filename })).saved
  } finally {
    await documents.discard({ id })
  }
}
