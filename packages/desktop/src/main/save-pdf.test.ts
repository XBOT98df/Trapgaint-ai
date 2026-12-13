import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { savePdf } from "./save-pdf"

const input = { title: "My report", content: "First line\nSecond line" }

function noWindow(): never {
  throw new Error("Unexpected print window")
}

test("rejects empty, malformed and over-limit input before opening a dialog", async () => {
  const invalid = [
    null,
    {},
    { title: 1, content: "ok" },
    { ...input, title: "\n" },
    { ...input, content: "  " },
    { ...input, title: "🌍".repeat(60) + "a" },
    { ...input, content: "🌍".repeat(30_000) + "a" },
  ]
  for (const item of invalid) {
    await expect(savePdf(item, { pick: noWindow, open: noWindow })).rejects.toThrow("INVALID_PDF_INPUT")
  }
})

test("suggests portable filenames and cancels without opening a print window", async () => {
  for (const [title, expected] of [
    ["../draft\\report:*?\u202e.PDF", "draft report.pdf"],
    ["CON.pdf", "_CON.pdf"],
    ["lpt1.file", "_lpt1.file.pdf"],
    ["...", "TrapGaint.pdf"],
    ["🌍".repeat(60), "🌍".repeat(60) + ".pdf"],
  ]) {
    const saved = await savePdf(
      { title, content: "🌍".repeat(30_000) },
      {
        async pick(name) {
          expect(name).toBe(expected)
          return undefined
        },
        open: noWindow,
      },
    )
    expect(saved).toBe(false)
  }
})

test("prints only inert text, writes the bytes to the chosen file, and cleans up the hidden window", async () => {
  const dir = await mkdtemp(join(tmpdir(), "trapgaint-pdf-"))
  const path = join(dir, "chosen.PDF")
  const doc = {
    title: "Report </title><script>bad()</script>",
    content: '日本語 & français\n<img src="https://example.com">',
  }
  let closed = false
  try {
    await writeFile(path, "previous version")
    const saved = await savePdf(doc, {
      pick: async () => path,
      open(options) {
        expect(options.show).toBe(false)
        expect(options.webPreferences).toMatchObject({
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          javascript: false,
          images: false,
        })
        expect(options.webPreferences?.preload).toBeUndefined()
        return {
          async loadURL(url) {
            expect(url).toStartWith("data:text/html;charset=utf-8;base64,")
            const html = Buffer.from(url.split(",")[1], "base64").toString()
            expect(html).toContain("default-src 'none'")
            expect(html).toContain("Report &lt;/title&gt;&lt;script&gt;bad()&lt;/script&gt;")
            expect(html).toContain('日本語 &amp; français\n&lt;img src="https://example.com"&gt;')
            expect(html).not.toMatch(/<(script|img)/i)
          },
          webContents: {
            async printToPDF(opts) {
              expect(opts).toMatchObject({ pageSize: "A4", preferCSSPageSize: true })
              return Buffer.from("%PDF-test")
            },
          },
          isDestroyed: () => closed,
          destroy() {
            closed = true
          },
        }
      },
    })
    expect(saved).toBe(true)
    expect(closed).toBe(true)
    expect(await readFile(path, "utf8")).toBe("%PDF-test")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test("closes the window after load, print and write errors and never overwrites an unconfirmed filename", async () => {
  const dir = await mkdtemp(join(tmpdir(), "trapgaint-pdf-"))
  const path = join(dir, "chosen")
  try {
    await writeFile(path + ".pdf", "existing")
    for (const failure of ["load", "print", "EEXIST"]) {
      let closed = false
      const result = savePdf(input, {
        pick: async () => path,
        open: () => ({
          async loadURL() {
            if (failure === "load") throw new Error("load")
          },
          webContents: {
            async printToPDF() {
              if (failure === "print") throw new Error("print")
              return Buffer.from("%PDF-test")
            },
          },
          isDestroyed: () => closed,
          destroy() {
            closed = true
          },
        }),
      })
      await expect(result).rejects.toThrow(failure)
      expect(closed).toBe(true)
    }
    expect(await readFile(path + ".pdf", "utf8")).toBe("existing")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
