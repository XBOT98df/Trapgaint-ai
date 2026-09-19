import { expect, test } from "@playwright/test"
import {
  assistantMessage,
  completedAssistantInfo,
  messageUpdated,
  partUpdated,
  reasoningPart,
  setupTimeline,
  shell,
  status,
  textPart,
  toolPart,
  userMessage,
} from "../performance/timeline-stability/fixture"

for (const summaries of [false, true]) {
  test(`model controls activity throughout a turn with reasoning summaries ${summaries ? "on" : "off"}`, async ({
    page,
  }, testInfo) => {
    const assistant = assistantMessage([], { completed: false })
    const timeline = await setupTimeline(page, {
      messages: [userMessage(), assistant],
      settings: { showReasoningSummaries: summaries },
    })
    const row = page.locator('[data-slot="session-turn-thinking"]')
    await expect(row).toHaveAttribute("role", "status")
    await expect(row).toHaveAccessibleName("Thinking")
    await expect(row.locator('[data-component="text-shimmer"]')).toBeVisible()

    // Reply text is not the status: the indicator stays "Thinking" while the model
    // streams its reply and runs tools, until it authors a status via update_activity.
    const progress =
      "I'll explore the current working directory to discover the codebase structure, key files, and configurations."
    await timeline.send(partUpdated(textPart("prt_activity_progress", progress)))
    await timeline.send(partUpdated(toolPart("prt_activity_read", "read", "running", { filePath: "hey" })))
    await expect(row).toHaveAccessibleName("Thinking")
    await expect(row.locator('[data-component="text-shimmer"]')).toBeVisible()
    await timeline.send(partUpdated(toolPart("prt_activity_read", "read", "completed", { filePath: "hey" })))
    await expect(row).toHaveAccessibleName("Thinking")
    await expect(row.locator('[data-state="leaving"]')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath("activity-without-status-tool.png") })

    await timeline.send(
      partUpdated(
        toolPart("prt_activity_1", "update_activity", "completed", {
          description: "Tracing the checkout error",
        }),
      ),
    )
    await expect(row.getByLabel("Tracing the checkout error", { exact: true })).toBeVisible()
    await expect(page.locator('[data-timeline-part-id="prt_activity_1"]')).toHaveCount(0)
    await timeline.send(partUpdated(shell("prt_activity_shell", "running")))
    await expect(row.getByLabel("Tracing the checkout error", { exact: true })).toBeVisible()
    await timeline.send(partUpdated(shell("prt_activity_shell", "completed", "done")))
    await timeline.send(partUpdated(reasoningPart("prt_activity_reason", "## Reviewing the failure")))
    await expect(row.getByLabel("Tracing the checkout error", { exact: true })).toBeVisible()

    await timeline.send(
      partUpdated(
        toolPart("prt_activity_2", "update_activity", "completed", {
          description: "Checking the authentication tests",
        }),
      ),
    )
    await expect(row.getByLabel("Checking the authentication tests", { exact: true })).toBeVisible()
    await expect(page.locator('[data-timeline-part-id="prt_activity_2"]')).toHaveCount(0)
    await expect(row.locator('[data-state="leaving"]')).toHaveCount(0)
    await page.screenshot({ path: testInfo.outputPath("activity.png") })

    await timeline.send(messageUpdated(completedAssistantInfo(assistant.info)))
    await timeline.send(status("idle"))
    await expect(row).toHaveCount(0)

    const nextUser = userMessage(undefined, { id: "msg_2000_activity_user", created: 1700000010000 })
    const nextAssistant = assistantMessage([], {
      id: "msg_2001_activity_assistant",
      parentID: nextUser.info.id,
      created: 1700000011000,
      completed: false,
    })
    await timeline.send(messageUpdated(nextUser.info))
    await timeline.send(messageUpdated(nextAssistant.info))
    await timeline.send(status("busy"))
    await expect(row).toHaveCount(1)
    await expect(row).toHaveAccessibleName("Thinking")
    await expect(row.locator('[data-component="text-shimmer"]')).toBeVisible()
    await expect(row.getByLabel("Checking the authentication tests", { exact: true })).toHaveCount(0)
  })
}
