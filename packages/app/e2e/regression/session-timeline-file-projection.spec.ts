import { expect, test } from "@playwright/test"
import { assistantMessage, setupTimeline, toolPart, userMessage } from "../performance/timeline-stability/fixture"

test("renders completed write content with final syntax highlighting", async ({ page }) => {
  const id = "prt_file_projection_write"
  const longValue = "x".repeat(1_100)
  await setupTimeline(page, {
    messages: [
      userMessage(),
      assistantMessage([
        toolPart(id, "write", "completed", {
          filePath: "src/write.ts",
          content: [
            "// generated source",
            'export const typed: string = "ready"',
            `export const written = { padding: "${longValue}", afterLimit: "highlighted" }`,
            "",
          ].join("\n"),
        }),
      ]),
    ],
    settings: { editToolPartsExpanded: true },
  })

  const content = page.locator(`[data-timeline-part-id="${id}"] [data-component="write-content"]`)
  await expect(content).toBeVisible()
  await expect
    .poll(() =>
      content.evaluate((element) => {
        const root = element.querySelector("diffs-container")?.shadowRoot
        if (!root) return { tokens: [], longLine: "" }
        const tokens: Array<{ text: string; color: string }> = []
        for (const node of root.querySelectorAll<HTMLElement>("[data-line] span")) {
          const text = (node.textContent ?? "").trim()
          if (text) tokens.push({ text, color: getComputedStyle(node).color })
        }
        const longLine = Array.from(root.querySelectorAll<HTMLElement>("[data-line]"))
          .find((line) => line.textContent?.includes("afterLimit"))
          ?.textContent?.trim()
        return { tokens, longLine: longLine ?? "" }
      }),
    )
    .toEqual({
      tokens: expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining("// generated source"), color: "rgb(117, 113, 94)" }),
        expect.objectContaining({ text: "export", color: "rgb(249, 38, 114)" }),
        expect.objectContaining({ text: "string", color: "rgb(102, 217, 239)" }),
      ]),
      longLine: expect.stringMatching(/afterLimit:\s*"highlighted"/),
    })
})

test("renders a completed single-file patch", async ({ page }) => {
  const id = "prt_file_projection_single_patch"
  await setupTimeline(page, {
    messages: [
      userMessage(),
      assistantMessage([
        toolPart(
          id,
          "apply_patch",
          "completed",
          { files: ["src/a.ts"] },
          {
            metadata: {
              files: [
                {
                  filePath: "src/a.ts",
                  relativePath: "src/a.ts",
                  type: "update",
                  additions: 1,
                  deletions: 1,
                  before: "export const value = 1\n",
                  after: "export const value = 2\n",
                },
              ],
            },
          },
        ),
      ]),
    ],
    settings: { editToolPartsExpanded: true },
  })

  await expect(page.locator(`[data-timeline-part-id="${id}"] [data-component="apply-patch-file-diff"]`)).toBeVisible()
})
