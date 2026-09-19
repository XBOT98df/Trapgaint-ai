import { expect, test } from "@playwright/test"
import { mockTrapGaintServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"

/**
 * A session created from the sidebar's "+" has to appear in the sidebar as soon as its
 * first prompt is sent, not only after the app is restarted. The list is fed by the home
 * session index, whose fetched page predates the new session, so the row can only come
 * from the optimistic event log laid over that index.
 */
const draftID = "draft_new_sidebar_live_session"
const directory = "C:/TrapGaint/NewSidebarLiveSession"
const server = `http://${process.env.PLAYWRIGHT_SERVER_HOST ?? "127.0.0.1"}:${process.env.PLAYWRIGHT_SERVER_PORT ?? "4096"}`

test("shows a newly created session in the sidebar without a restart", async ({ page }) => {
  const created: string[] = []

  await mockTrapGaintServer(page, {
    directory,
    project: {
      id: "proj_new_sidebar_live_session",
      worktree: directory,
      vcs: "git",
      name: "new-sidebar-live-session",
      time: { created: 1_700_000_000_000, updated: 1_700_000_000_000 },
      sandboxes: [],
    },
    provider: {
      all: [
        {
          id: "trapgaint",
          name: "TrapGaint",
          models: {
            "free-model": {
              id: "free-model",
              name: "Free Model",
              cost: { input: 0, output: 0 },
              limit: { context: 200_000 },
            },
          },
        },
      ],
      connected: ["trapgaint"],
      default: { providerID: "trapgaint", modelID: "free-model" },
    },
    sessions: [
      {
        id: "ses_existing",
        directory,
        projectID: "proj_new_sidebar_live_session",
        title: "Existing session",
        time: { created: 1_700_000_000_000, updated: 1_700_000_000_000 },
      },
    ],
    onSessionCreate: (session) => created.push(session.id),
    pageMessages: () => ({ items: [] }),
  })

  await page.addInitScript(
    ({ directory, draftID, server }) => {
      localStorage.setItem("settings.v3", JSON.stringify({ general: { newLayoutDesigns: true } }))
      localStorage.setItem(
        "trapgaint.global.dat:server",
        JSON.stringify({
          projects: { local: [{ worktree: directory, expanded: true }] },
          lastProject: { local: directory },
        }),
      )
      localStorage.setItem(
        "trapgaint.window.browser.dat:tabs",
        JSON.stringify([{ type: "draft", draftID, server, directory }]),
      )
    },
    { directory, draftID, server },
  )

  await page.goto(`/new-session?draftId=${draftID}`)

  const rows = page.locator('[data-action="sidebar-session"]')
  await expectAppVisible(rows.filter({ hasText: "Existing session" }))
  await expect(rows).toHaveCount(1)

  const input = page.locator('[data-component="prompt-input-v2"] [data-component="prompt-input"]')
  await expectAppVisible(input)
  await input.fill("first prompt")
  await input.press("Enter")

  await expect.poll(() => created.length).toBe(1)
  await expect(page.locator(`[data-action="sidebar-session"][data-session-id="${created[0]}"]`)).toBeVisible()
  await expect(rows).toHaveCount(2)
})
