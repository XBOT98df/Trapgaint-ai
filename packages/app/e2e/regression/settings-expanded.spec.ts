import { expect, test } from "@playwright/test"
import {
  assistantMessage,
  setupTimeline,
  userMessage,
  textPart,
  reasoningPart,
} from "../performance/timeline-stability/fixture"

test("expanded settings expose working pages and preserve Providers", async ({ page }, testInfo) => {
  await setupTimeline(page, { messages: [userMessage(), assistantMessage([])] })
  await page.keyboard.press("Control+,")
  const dialog = page.locator(".settings-v2-dialog")
  await expect(dialog.getByRole("heading", { name: "General", exact: true })).toBeVisible()
  for (const [tab, heading] of [
    ["Appearance", "Appearance"],
    ["Personalization", "Personalization"],
    ["Notifications", "Notifications"],
    ["Configuration", "Configuration"],
    ["MCP servers", "MCP servers"],
    ["Data controls", "Data controls"],
    ["About", "About"],
  ]) {
    await dialog.getByRole("tab", { name: tab, exact: true }).click()
    await expect(dialog.getByRole("heading", { name: heading, exact: true, level: 2 })).toBeVisible()
  }
  await dialog.getByRole("tab", { name: "Providers", exact: true }).click()
  await expect(dialog.getByRole("heading", { name: "Providers", level: 2, exact: true })).toBeVisible()
  await expect(dialog.getByText("Connected providers", { exact: true })).toBeVisible()
  await expect(dialog.getByRole("tab", { name: "Servers", exact: true })).toHaveCount(0)
  await dialog.getByRole("tab", { name: "Appearance", exact: true }).click()
  await dialog
    .getByRole("group", { name: "Theme mode", exact: true })
    .getByRole("button", { name: "Dark", exact: true })
    .click()
  await page.screenshot({ path: testInfo.outputPath("settings-appearance-dark.png") })
  await dialog
    .getByRole("group", { name: "Theme mode", exact: true })
    .getByRole("button", { name: "Light", exact: true })
    .click()
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "light")
  await page.screenshot({ path: testInfo.outputPath("settings-appearance-light.png") })
  await expect(dialog.getByRole("searchbox", { name: "Search settings", exact: true })).toHaveCount(0)
  await dialog.getByRole("tab", { name: "Notifications", exact: true }).click()
  await expect(dialog.locator('[data-action="settings-notifications-agent"]')).toBeVisible()
})

test("accessibility and composer preferences persist and affect the app", async ({ page }) => {
  await setupTimeline(page, { messages: [userMessage(), assistantMessage([])] })
  await page.keyboard.press("Control+,")
  const dialog = page.locator(".settings-v2-dialog")
  await dialog.locator('[data-action="settings-send-shortcut"]').click()
  await page.getByRole("option", { name: "⌘ / Ctrl + Enter", exact: true }).click()
  await dialog.getByRole("tab", { name: "Appearance", exact: true }).click()
  await dialog
    .locator('[data-component="switch"]')
    .filter({ has: page.getByRole("switch", { name: "Reduce motion", exact: true }) })
    .locator('[data-slot="switch-control"]')
    .click()
  await expect(page.locator("html")).toHaveAttribute("data-reduced-motion", "true")

  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("settings.v3") ?? "{}").general.sendShortcut))
    .toBe("mod-enter")
  await page.keyboard.press("Escape")
  const composer = page.locator('[data-component="prompt-input"][contenteditable="true"]')
  await composer.fill("First line")
  await composer.press("Enter")
  await composer.press("x")
  await expect(composer).toContainText("First line")
  await expect(composer).toContainText("x")
  await page.keyboard.press("Control+,")
  await dialog.getByRole("tab", { name: "Appearance", exact: true }).click()
  await expect(dialog.getByRole("switch", { name: "Reduce motion", exact: true })).toBeChecked()
})

test("permission changes send a narrow configuration patch", async ({ page }) => {
  await setupTimeline(page, { messages: [userMessage(), assistantMessage([])] })
  const writes: unknown[] = []
  await page.route("**/global/config", async (route) => {
    if (route.request().method() === "PATCH") writes.push(route.request().postDataJSON())
    await route.fulfill({ json: { permission: { bash: "ask" } } })
  })
  await page.keyboard.press("Control+,")
  const dialog = page.locator(".settings-v2-dialog")
  await dialog.getByRole("tab", { name: "Configuration", exact: true }).click()
  const row = dialog
    .locator('[data-component="settings-v2-row"]')
    .filter({ has: page.getByText("Run shell commands", { exact: true }) })
  await row.getByRole("button").click()
  await page.getByRole("option", { name: "Ask for approval", exact: true }).click()
  await expect.poll(() => writes).toEqual([{ permission: { bash: "ask" } }])
})

test("settings navigation remains usable on a narrow screen", async ({ page }, testInfo) => {
  await setupTimeline(page, { messages: [userMessage(), assistantMessage([])], viewport: { width: 390, height: 844 } })
  await page.keyboard.press("Control+,")
  const dialog = page.locator(".settings-v2-dialog")
  await dialog.getByRole("tab", { name: "Appearance", exact: true }).click()
  await expect(dialog.getByRole("heading", { name: "Appearance", level: 2, exact: true })).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath("settings-mobile.png") })
})

test("saved personalization reaches regular model requests", async ({ page }, testInfo) => {
  await setupTimeline(page, { messages: [userMessage(), assistantMessage([])] })
  const requests: { parts: { type: string; text?: string; synthetic?: boolean; id: string }[] }[] = []
  await page.route("**/session/*/prompt_async", async (route) => {
    requests.push(route.request().postDataJSON())
    await route.fulfill({ status: 204 })
  })
  await page.keyboard.press("Control+,")
  const dialog = page.locator(".settings-v2-dialog")
  await dialog.getByRole("tab", { name: "Personalization", exact: true }).click()
  await dialog.getByRole("textbox", { name: "Nickname", exact: true }).fill("Anika")
  await dialog.getByRole("textbox", { name: "Custom instructions" }).fill("Use metric units.")
  await dialog
    .locator('[data-component="switch"]')
    .filter({ has: page.getByRole("switch", { name: "Enable personalization", exact: true }) })
    .locator('[data-slot="switch-control"]')
    .click()
  await expect(dialog.getByRole("switch", { name: "Enable personalization", exact: true })).toBeChecked()
  await page.screenshot({ path: testInfo.outputPath("settings-personalization.png") })
  await page.keyboard.press("Escape")
  const composer = page.locator('[data-component="prompt-input"][contenteditable="true"]')
  await composer.fill("Explain this code")
  await composer.press("Enter")
  await expect.poll(() => requests.length).toBe(1)
  expect(requests[0].parts.some((part) => part.synthetic && part.text?.includes("Use metric units.") && part.id)).toBe(
    true,
  )
  expect(requests[0].parts.some((part) => part.text === "Explain this code")).toBe(true)
})

test("Ayu text stays readable and Light survives reopening the app", async ({ page }, testInfo) => {
  await setupTimeline(page, { messages: [userMessage(), assistantMessage([])] })
  await page.emulateMedia({ colorScheme: "dark" })
  await page.keyboard.press("Control+,")
  const dialog = page.locator(".settings-v2-dialog")
  await dialog.getByRole("tab", { name: "Appearance", exact: true }).click()
  await dialog.locator('[data-action="settings-theme"]').click()
  await page.getByRole("option", { name: "Ayu", exact: true }).click()
  const modes = dialog.getByRole("group", { name: "Theme mode", exact: true })
  await modes.getByRole("button", { name: "Dark", exact: true }).click()
  await expect(page.locator("html")).toHaveAttribute("data-theme", "ayu")
  await expect(dialog.locator(".settings-v2-subtitle")).toHaveCSS("color", "rgb(179, 179, 179)")
  await expect(dialog.locator(".settings-v2-nav-sections")).toHaveCSS("scrollbar-width", "none")
  await expect(dialog.getByRole("tabpanel")).toHaveCSS("scrollbar-width", "none")
  await page.screenshot({ path: testInfo.outputPath("settings-ayu-dark.png") })
  await modes.getByRole("button", { name: "Light", exact: true }).click()
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "light")
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-theme", "ayu")
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", "light")
  await expect.poll(() => page.evaluate(() => localStorage.getItem("trapgaint-color-scheme"))).toBe("light")
  await expect(page.locator('[data-component="prompt-input"][contenteditable="true"]')).toBeEditable()
  await page.keyboard.press("Control+,")
  await dialog.getByRole("tab", { name: "Appearance", exact: true }).click()
  await expect(modes.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/)
  await page.screenshot({ path: testInfo.outputPath("settings-ayu-light-restored.png") })
})

test("dark mode renders agent prose in white without dimming", async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await setupTimeline(page, {
    messages: [
      userMessage(),
      assistantMessage([
        reasoningPart("prt_settings_reasoning", "Checking the application theme and saved preferences."),
        textPart("prt_settings_response", "The settings update is complete and verified."),
      ]),
    ],
    settings: { showReasoningSummaries: true },
  })
  const response = page.locator('[data-component="text-part"] [data-component="markdown"]')
  const reasoning = page.locator('[data-component="reasoning-part"] [data-component="markdown"]')
  await expect(response).toHaveCSS("color", "rgb(255, 255, 255)")
  await expect(reasoning).toHaveCSS("color", "rgb(255, 255, 255)")
  await expect(reasoning).toHaveCSS("opacity", "1")
  await page.screenshot({ path: testInfo.outputPath("agent-white-text.png") })
})
