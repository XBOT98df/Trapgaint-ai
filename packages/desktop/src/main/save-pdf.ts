import { writeFile } from "node:fs/promises"
import type { BrowserWindow, BrowserWindowConstructorOptions, WebContents } from "electron"

type PdfWindow = Pick<BrowserWindow, "loadURL" | "isDestroyed" | "destroy"> & {
  webContents: Pick<WebContents, "printToPDF">
}

export async function savePdf(
  input: unknown,
  options: {
    pick: (filename: string) => Promise<string | undefined>
    open: (options: BrowserWindowConstructorOptions) => PdfWindow
  },
) {
  if (
    !input ||
    typeof input !== "object" ||
    !("title" in input) ||
    typeof input.title !== "string" ||
    input.title.length > 120 ||
    !input.title.trim() ||
    !("content" in input) ||
    typeof input.content !== "string" ||
    input.content.length > 60_000 ||
    !input.content.trim()
  ) {
    throw new TypeError("INVALID_PDF_INPUT")
  }
  const title = input.title.trim()
  const path = await options.pick(pdfFilename(title))
  if (!path) return false

  const win = options.open({
    show: false,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      partition: "trapgaint-pdf",
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: false,
      images: false,
      devTools: false,
    },
  })
  try {
    const document = `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'">
<title>${escapeText(title)}</title>
<style>
  @page { size: A4; margin: 20mm; }
  body { margin: 0; font: 11pt/1.55 system-ui, sans-serif; color: #222a35; overflow-wrap: anywhere; }
  h1 { margin: 0 0 16pt; padding-bottom: 10pt; border-bottom: 1pt solid #cbd2dc;
       font-size: 21pt; line-height: 1.2; color: #111827; break-after: avoid; }
  main { white-space: pre-wrap; unicode-bidi: plaintext; tab-size: 4; orphans: 3; widows: 3; }
</style></head><body><h1 dir="auto">${escapeText(title)}</h1><main dir="auto">${escapeText(input.content)}</main></body></html>`
    await win.loadURL("data:text/html;charset=utf-8;base64," + Buffer.from(document).toString("base64"))
    const bytes = await win.webContents.printToPDF({ pageSize: "A4", preferCSSPageSize: true, generateTaggedPDF: true })
    // Only the exact path confirmed in the dialog may overwrite an existing file.
    const exact = /\.pdf$/i.test(path)
    await writeFile(exact ? path : path + ".pdf", bytes, { flag: exact ? "w" : "wx" })
    return true
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}

function escapeText(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

function pdfFilename(title: string) {
  const name = title
    .replace(/[\p{Cc}\p{Cf}<>:"/\\|?*]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/\.pdf$/i, "")
    .replace(/^[. ]+/, "")
  // Keep the suggested name within the filesystem limit even for multibyte characters.
  const stem =
    Array.from(name)
      .slice(0, 60)
      .join("")
      .replace(/[. ]+$/, "") || "TrapGaint"
  return (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i.test(stem) ? "_" : "") + stem + ".pdf"
}
