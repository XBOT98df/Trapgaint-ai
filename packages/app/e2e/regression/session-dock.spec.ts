import { expect, test } from "@playwright/test"
import { setupTimelineBenchmark } from "../performance/timeline/session-timeline-benchmark.fixture"
import { createReviewDiffs } from "../performance/timeline/timeline-test-helpers"

test("session tools share one resizable pane and return to chat on a phone", async ({ page }) => {
  const session = await setupTimelineBenchmark(page, {
    historyTurns: 2,
    eventBatch: 1,
    newLayoutDesigns: true,
    vcsDiff: createReviewDiffs(),
  })
  const chat = page.locator('[data-slot="session-conversation-pane"]')
  const browser = page.getByRole("region", { name: "Browser", exact: true })
  const resize = page.getByRole("separator", { name: "Resize panels" })
  await page.getByRole("button", { name: "Preview", exact: true }).click()
  await expect(browser.getByRole("textbox")).toBeEditable()
  await expect(resize).toBeVisible()
  await expect
    .poll(async () => (await chat.boundingBox())!.width + (await browser.boundingBox())!.width)
    .toBe((await page.locator('[data-component="session-panels"]').boundingBox())!.width)
  const width = (await chat.boundingBox())!.width
  await resize.press("ArrowLeft")
  await expect(resize).toHaveAttribute("aria-valuenow", String(width - 16))
  await browser.getByRole("button", { name: "Expand panel" }).click()
  await expect(chat).toHaveAttribute("inert", "")
  await browser.getByRole("button", { name: "Restore split view" }).click()
  await expect(resize).toHaveAttribute("aria-valuenow", String(width - 16))
  await page.getByRole("button", { name: "Toggle review" }).click()
  await expect(browser).toHaveCount(0)
  await expect(page.locator("#review-panel")).toBeVisible()
  await page.getByRole("button", { name: "Background tasks" }).click()
  await expect(page.locator("#review-panel")).toHaveCount(0)
  const tasks = page.getByRole("region", { name: "Background tasks" })
  await expect(tasks).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(chat).toBeHidden()
  await expect(resize).toHaveCount(0)
  await expect(tasks.getByRole("button", { name: "Expand panel" })).toHaveCount(0)
  await tasks.getByRole("button", { name: "Close", exact: true }).click()
  await expect(session.scroller).toBeVisible()
  await expect(chat).not.toHaveAttribute("inert", "")
  await expect(tasks).toHaveCount(0)
})
