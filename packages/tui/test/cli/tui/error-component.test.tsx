/** @jsxImportSource @opentui/solid */
import { testRender } from "@opentui/solid"
import { expect, test } from "bun:test"
import { ErrorComponent } from "../../../src/component/error-component"
import { ClipboardProvider } from "../../../src/context/clipboard"
import { ExitProvider } from "../../../src/context/exit"

test("crash feedback keeps the report on the clipboard for review", async () => {
  const reports: string[] = []
  const clipboard = {
    async write(text: string) {
      reports.push(text)
    },
  }
  const app = await testRender(
    () => (
      <ExitProvider exit={() => {}}>
        <ClipboardProvider value={clipboard}>
          <ErrorComponent error={new Error("Example failure")} reset={() => {}} />
        </ClipboardProvider>
      </ExitProvider>
    ),
    { width: 96, height: 32 },
  )
  try {
    await app.renderOnce()
    expect(app.captureCharFrame()).toContain("https://trapgaint.bond/community")
    expect(reports).toHaveLength(0)
    app.mockInput.pressKey("c")
    await app.renderOnce()
    expect(reports).toHaveLength(1)
    expect(reports[0]).toContain("Error: Example failure")
    expect(reports[0]).toContain("Terminal:")
    expect(reports[0]).not.toContain("github.com/")
    expect(app.captureCharFrame()).toContain("Remove private details before sharing")
  } finally {
    app.renderer.destroy()
  }
})
