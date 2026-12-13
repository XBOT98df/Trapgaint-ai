import { afterEach, beforeAll, expect, mock, test } from "bun:test"
import { createSignal } from "solid-js"
import { createComponent, render } from "solid-js/web"
import solid from "vite-plugin-solid"
import { collectPreviewServers } from "@/pages/session/preview-server"

const host = document.createElement("div")
const openExternal = mock((_url: string) => {})
let dispose: VoidFunction | undefined
let preview: typeof import("@/pages/session/session-preview-tab").SessionPreviewTab

beforeAll(async () => {
  const transform = solid({ hot: false }).transform as (source: string, path: string) => Promise<{ code: string }>
  Bun.plugin({
    name: "test-session-preview",
    setup(build) {
      build.onLoad({ filter: /[/\\](session-preview-tab|menu-v2)\.tsx$/ }, async ({ path }) => {
        const result = await transform(await Bun.file(path).text(), path)
        return {
          loader: "ts",
          contents: result.code.replace(/@\/context\/(language|platform)/g, "preview-test:host"),
        }
      })
      build.onLoad({ namespace: "preview-test", filter: /^host$/ }, () => ({
        loader: "object",
        exports: { useLanguage: () => ({ t: (key: string) => key }), usePlatform: () => ({ openExternal }) },
      }))
    },
  })
  const { SessionPreviewTab } = await import("@/pages/session/session-preview-tab")
  preview = SessionPreviewTab
})

function mount() {
  // Keep iframe navigation entirely local to the test DOM, even when a real dev server is running.
  const navigation = (
    window as Window & { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }
  ).happyDOM.settings.navigation
  const previous = navigation.disableChildFrameNavigation
  navigation.disableChildFrameNavigation = true
  document.body.append(host)
  const [log, setLog] = createSignal("")
  const unmount = render(
    () => createComponent(preview, { servers: () => collectPreviewServers([{ text: log(), at: 1 }]) }),
    host,
  )
  dispose = () => {
    unmount()
    navigation.disableChildFrameNavigation = previous
  }
  return setLog
}

afterEach(() => {
  dispose?.()
  host.remove()
  openExternal.mockClear()
})

function button(key: string) {
  const control = host.querySelector<HTMLButtonElement>('button[aria-label="' + key + '"]')
  if (!control) throw new Error("Missing control " + key)
  return control
}

function type(value: string) {
  const field = host.querySelector("input")!
  field.focus()
  field.value = value
  field.dispatchEvent(new Event("input", { bubbles: true }))
  return field
}

const submit = () => host.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }))
const address = () => host.querySelector("iframe")?.getAttribute("src")

test("preview navigation follows detected servers until a user chooses a page", () => {
  const detect = mount()
  const back = button("common.goBack")
  const forward = button("common.goForward")
  expect(back.disabled).toBe(true)
  expect(forward.disabled).toBe(true)
  expect(button("session.preview.openExternal").disabled).toBe(true)
  detect("http://localhost:4444")
  button("session.preview.reload").click()
  expect(back.disabled).toBe(true)
  detect("http://localhost:5173")
  expect(address()).toBe("http://localhost:5173")
  expect(button("session.preview.servers")).toBeDefined()
  back.click()
  expect(address()).toBe("http://localhost:4444")
  expect(back.disabled).toBe(true)
  forward.click()
  expect(address()).toBe("http://localhost:5173")
  back.click()
  type(":8080/docs")
  submit()
  expect(forward.disabled).toBe(true)
  detect("http://localhost:9000")
  expect(address()).toBe("http://localhost:8080/docs")
  expect(openExternal).not.toHaveBeenCalled()
  button("session.preview.openExternal").click()
  expect(openExternal).toHaveBeenCalledWith("http://localhost:8080/docs")
  button("session.preview.reload").click()
  back.click()
  expect(address()).toBe("http://localhost:4444")
})

test("a detected URL never interrupts editing and invalid input never reaches the frame", () => {
  const detect = mount()
  const field = type("http://localhost.example.com")
  detect("http://localhost:4173")
  expect(field.value).toBe("http://localhost.example.com")
  submit()
  expect(field.getAttribute("aria-invalid")).toBe("true")
  expect(address()).toBeUndefined()
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
  expect(address()).toBe("http://localhost:4173")
  expect(field.value).toBe("localhost:4173")
  expect(field.hasAttribute("aria-invalid")).toBe(false)
  expect(host.querySelector("iframe")?.referrerPolicy).toBe("no-referrer")
  expect(host.querySelector("iframe")?.sandbox.contains("allow-top-navigation")).toBe(false)
})
