import { afterEach, beforeAll, expect, mock, test } from "bun:test"
import { resolveTemplate, translator } from "@solid-primitives/i18n"
import { createComponent, render } from "solid-js/web"
import solid from "vite-plugin-solid"
import type { ToolComponent, ToolProps } from "@trapgaint-ai/session-ui/message-part"
import type { Platform } from "@/context/platform"
import { chatCopy } from "@/pages/workbench/chat-copy"

const tools = new Map<string, ToolComponent>()
let platform: Pick<Platform, "savePdf" | "openAlarm"> = {}

beforeAll(async () => {
  // Bun does not compile Solid JSX. Use the app's transform and scope the host
  // stubs to this component so other browser tests can use their own providers.
  Bun.plugin({
    name: "test-device-actions",
    setup(build) {
      build.onLoad({ filter: /workbench[/\\]device-actions\.tsx$/ }, async ({ path }) => {
        const transform = solid({ hot: false }).transform as (source: string, path: string) => Promise<{ code: string }>
        const result = await transform(await Bun.file(path).text(), path)
        return {
          loader: "ts",
          contents: result.code
            .replace("@trapgaint-ai/session-ui/message-part", "device-test:host")
            .replace("@/context/platform", "device-test:host")
            .replace("@/context/language", "device-test:host"),
        }
      })
      build.onLoad({ namespace: "device-test", filter: /^host$/ }, () => ({
        loader: "object",
        exports: {
          ToolRegistry: {
            register: (tool: { name: string; render: ToolComponent }) => tools.set(tool.name, tool.render),
          },
          usePlatform: () => platform,
          useLanguage: () => ({ t: translator(() => chatCopy, resolveTemplate) }),
        },
      }))
    },
  })
  await import("@/pages/workbench/device-actions")
})

const pdf = { tool: "create_pdf", input: { title: "Trip", content: "Day one\n東京" } }
const alarm = { tool: "set_alarm", input: { hour: 7, minute: 5, label: "Train" } }
const host = document.createElement("div")
let dispose: (() => void) | undefined

function mount(props: Pick<ToolProps, "tool" | "input"> & Partial<ToolProps>) {
  const component = tools.get(props.tool)
  if (!component) throw new Error("Missing renderer for " + props.tool)
  document.body.append(host)
  dispose = render(
    () =>
      createComponent(component, { status: "completed", metadata: { action: props.tool }, output: "Result", ...props }),
    host,
  )
  return host.querySelector("button")
}

afterEach(() => {
  dispose?.()
  host.remove()
  platform = {}
})

test("PDF preview waits for a tap, ignores repeated taps while busy and allows retry after cancellation", async () => {
  const save = mock(async () => true).mockResolvedValueOnce(false)
  platform.savePdf = save
  const button = mount(pdf)
  if (!button) throw new Error("Missing PDF button")
  expect(button.textContent).toBe(chatCopy["workbench.chat.savePdf"])
  expect(host.querySelector("details p")?.textContent).toBe(pdf.input.content)
  host.querySelector("summary")?.click()
  expect(save).not.toHaveBeenCalled()
  button.click()
  expect(button.disabled).toBe(true)
  button.click()
  await Promise.resolve()
  expect(save).toHaveBeenCalledTimes(1)
  expect(save).toHaveBeenCalledWith(pdf.input)
  expect(host.querySelector('[role="status"]')?.textContent).toBe(chatCopy["workbench.chat.pdfCanceled"])
  expect(button.disabled).toBe(false)
  button.click()
  await Promise.resolve()
  expect(save).toHaveBeenCalledTimes(2)
  expect(host.querySelector('[role="status"]')?.textContent).toBe(chatCopy["workbench.chat.pdfSaved"])
  expect(button.textContent).toBe(chatCopy["workbench.chat.savePdfAgain"])
})

test("an existing alarm opens Clock only on an explicit tap", async () => {
  const open = mock(async () => {})
  platform.openAlarm = open
  const button = mount(alarm)
  if (!button) throw new Error("Missing alarm button")
  expect(host.querySelector("strong")?.textContent).toContain("07:05")
  expect(button.textContent).toBe(chatCopy["workbench.chat.openAlarm"])
  expect(open).not.toHaveBeenCalled()
  button.click()
  await Promise.resolve()
  expect(open).toHaveBeenCalledTimes(1)
  expect(open).toHaveBeenCalledWith(alarm.input)
  expect(host.querySelector('[role="status"]')?.textContent).toBe(chatCopy["workbench.chat.alarmOpened"])
  expect(button.textContent).toBe(chatCopy["workbench.chat.openAlarmAgain"])
  button.dispatchEvent(new MouseEvent("click", { detail: 2, bubbles: true }))
  await Promise.resolve()
  expect(open).toHaveBeenCalledTimes(1)
})

test("a rejected Clock request shows a failure and enables retry", async () => {
  platform.openAlarm = async () => {
    throw new Error("Clock unavailable")
  }
  const button = mount(alarm)
  if (!button) throw new Error("Missing alarm button")
  button.click()
  await Promise.resolve()
  expect(host.querySelector('[role="status"]')?.textContent).toBe(chatCopy["workbench.chat.alarmFailed"])
  expect(button.disabled).toBe(false)
})

test.each([pdf, alarm])("a device without the required capability disables the action", (props) => {
  expect(mount(props)?.disabled).toBe(true)
  expect(host.querySelector('[role="status"]')?.textContent).toBe(chatCopy["workbench.chat.deviceUnavailable"])
})

test.each([
  { ...pdf, status: "running" },
  { ...alarm, status: "error" },
  { ...pdf, metadata: { action: "set_alarm" } },
  { ...pdf, input: { title: " ", content: "Body" } },
  { ...pdf, input: { title: "Title", content: "x".repeat(60_001) } },
  { ...alarm, input: { hour: 24, minute: 0 } },
  { ...alarm, input: { hour: 7, minute: 1.5 } },
  { ...alarm, input: { hour: 7, minute: 0, label: 1 } },
])("incomplete or malformed calls only show the tool output", (props) => {
  platform = { openAlarm: async () => {}, savePdf: async () => true }
  expect(mount(props)).toBeNull()
  expect(host.textContent).toBe("Result")
})
