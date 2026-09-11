import { expect, type Locator, type Page } from "@playwright/test"

export const APP_READY_TIMEOUT = 30_000

export async function expectAppVisible(locator: Locator) {
  await expect(locator).toBeVisible({ timeout: APP_READY_TIMEOUT })
}

export async function expectSessionTitle(page: Page, title: string) {
  // The legacy layout renders the open session's title as the timeline's <h1>. The new layout
  // drops that header entirely and marks the open session in the sidebar with aria-current
  // instead, so accept whichever of the two this build shows.
  const heading = page.getByRole("heading", { name: title })
  const current = page.locator('[aria-current="page"]').filter({ hasText: title })
  await expectAppVisible(heading.or(current).first())
}
