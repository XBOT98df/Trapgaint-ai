import { afterEach, beforeAll, expect, mock, test } from "bun:test"
import { dirname } from "node:path"
import { resolveTemplate, translator } from "@solid-primitives/i18n"
import { createSignal } from "solid-js"
import { createComponent, render } from "solid-js/web"
import solid from "vite-plugin-solid"
import { pulseID } from "@/hooks/provider-catalog"
import { dict } from "@/i18n/en"
import { dismissOnBack, registerBackDismiss } from "../../mobile/src/back-button"

const host = document.createElement("div")
const finish = mock(() => {})
const connect = mock((_id?: string, _onConnected?: VoidFunction) => {})
const save = mock(async (_value: "manual" | "disabled") => {})
let dispose: VoidFunction | undefined
let steps: typeof import("@/pages/workbench/onboarding-steps").OnboardingSteps

beforeAll(async () => {
  // Compile the real steps and icons with Solid while keeping the host bindings local to this suite.
  const transform = solid({ hot: false }).transform as (source: string, path: string) => Promise<{ code: string }>
  Bun.plugin({
    name: "test-workbench-onboarding",
    setup(build) {
      const compile = async (path: string) => {
        const result = await transform(await Bun.file(path).text(), path)
        return {
          loader: "ts" as const,
          contents: result.code
            .replace(/@\/context\/(language|platform|server-sdk|server-sync|server)/g, "onboarding-test:host")
            .replace("@tanstack/solid-query", "onboarding-test:host")
            .replace(/@trapgaint-ai\/ui\/(logo|provider-icon|spinner)"/g, 'onboarding-icon:$1"')
            .replace('"./logo"', '"onboarding-icon:logo"')
            .replaceAll("./provider-icons/", dirname(path).replaceAll("\\", "/") + "/provider-icons/"),
        }
      }
      build.onLoad({ filter: /workbench[/\\]onboarding-steps\.tsx$/ }, ({ path }) => compile(path))
      build.onLoad({ filter: /components[/\\]pulse-sign-in\.tsx$/ }, ({ path }) => compile(path))
      build.onLoad({ namespace: "onboarding-icon", filter: /.*/ }, ({ path }) =>
        compile(Bun.resolveSync("@trapgaint-ai/ui/" + path, import.meta.dir)),
      )
      build.onLoad({ namespace: "onboarding-test", filter: /^host$/ }, () => ({
        loader: "object",
        exports: {
          useLanguage: () => ({ t: translator(() => dict, resolveTemplate) }),
          usePlatform: () => ({ os: "android", platform: "desktop", onSystemBack: registerBackDismiss }),
          useQueryClient: () => ({}),
          useServer: () => ({ isLocal: () => true }),
          useServerSDK: () => () => ({}),
          useServerSync: () => () => ({ data: { provider: { all: new Map() } } }),
        },
      }))
    },
  })
  const { OnboardingSteps } = await import("@/pages/workbench/onboarding-steps")
  steps = OnboardingSteps
})

function mount(sharing?: "manual" | "disabled" | "auto", pulse?: boolean) {
  const [connected, setConnected] = createSignal(pulse)
  const providers = [
    { id: "openai", name: "OpenAI", connected: false },
    { id: "anthropic", name: "Anthropic", connected: true },
  ]
  document.body.append(host)
  dispose = render(
    () =>
      createComponent(steps, {
        get providers() {
          const active = connected()
          return active === undefined
            ? providers
            : [...providers, { id: pulseID, name: "TrapGaint Pulse", connected: active }]
        },
        get signIn() {
          return connected() === false
        },
        connect,
        sharing,
        save,
        finish,
      }),
    host,
  )
  return setConnected
}

afterEach(() => {
  dispose?.()
  host.remove()
  for (const handler of [connect, save, finish]) handler.mockClear()
})

function control(selector: string) {
  const element = host.querySelector<HTMLButtonElement | HTMLInputElement>(selector)
  if (!element) throw new Error("Missing " + selector)
  return element
}

const step = () => host.querySelector<HTMLElement>(".wb-onboarding")?.dataset.step
const next = () => control(".wb-onboarding-primary").click()

test("connecting Pulse advances from welcome to sharing as the sign-in controls unmount", () => {
  const setConnected = mount("manual", false)
  expect(step()).toBe("welcome")
  expect(control(".tg-login").textContent).toBe(dict["pulse.login"])
  setConnected(true)
  expect(host.querySelector(".tg-skip")).toBeNull()
  expect(step()).toBe("sharing")
  expect(finish).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
})

test("connecting Pulse finishes once when sharing is unavailable", () => {
  const setConnected = mount(undefined, false)
  setConnected(true)
  expect(finish).toHaveBeenCalledTimes(1)
})

test("existing connections and removing Pulse do not advance the welcome screen", () => {
  const setConnected = mount("manual", true)
  expect(step()).toBe("welcome")
  setConnected(false)
  setConnected(undefined)
  expect(step()).toBe("welcome")
  expect(finish).not.toHaveBeenCalled()
})

test("a late Pulse connection after skipping sign-in leaves the provider screen open", () => {
  const setConnected = mount("manual", false)
  control(".tg-skip").click()
  setConnected(true)
  expect(step()).toBe("providers")
  expect(finish).not.toHaveBeenCalled()
})

test("Android Back and the navigation arrows follow visited steps without committing changes", () => {
  mount("manual")
  expect(step()).toBe("welcome")
  expect(dismissOnBack()).toBe(false)
  expect(control("nav button:last-child").disabled).toBe(true)
  next()
  expect(step()).toBe("providers")
  expect(document.activeElement).toBe(host.querySelector("h1"))
  next()
  expect(step()).toBe("sharing")
  control('input[name="sharing"][value="disabled"]').click()
  expect(dismissOnBack()).toBe(true)
  expect(step()).toBe("providers")
  control("nav button:first-child").click()
  expect(step()).toBe("welcome")
  control("nav button:last-child").click()
  expect(step()).toBe("providers")
  control(".wb-onboarding-skip").click()
  expect(finish).toHaveBeenCalledTimes(1)
  expect(save).not.toHaveBeenCalled()
})

test("the picker and available provider cards connect only on demand", () => {
  mount()
  expect(connect).not.toHaveBeenCalled()
  control(".wb-onboarding-secondary").click()
  expect(connect).toHaveBeenCalledTimes(1)
  expect(connect.mock.calls[0][0]).toBeUndefined()
  expect(step()).toBe("welcome")
  connect.mock.calls[0][1]?.()
  expect(step()).toBe("providers")
  expect(control('[data-provider-id="anthropic"]').disabled).toBe(true)
  control('[data-provider-id="openai"]').click()
  expect(connect).toHaveBeenLastCalledWith("openai")
  next()
  expect(finish).toHaveBeenCalledTimes(1)
  expect(save).not.toHaveBeenCalled()
})

test("finishing with the existing sharing setting leaves the server untouched", () => {
  mount("disabled")
  next()
  next()
  expect(host.querySelector<HTMLInputElement>('input[name="sharing"]:checked')?.value).toBe("disabled")
  next()
  expect(finish).toHaveBeenCalledTimes(1)
  expect(save).not.toHaveBeenCalled()
})

test("automatic sharing is disclosed and only changed with an explicit selection", async () => {
  mount("auto")
  next()
  next()
  expect(host.textContent).toContain(dict["workbench.onboarding.automatic"])
  expect(control(".wb-onboarding-primary").disabled).toBe(true)
  expect(save).not.toHaveBeenCalled()
  control('input[name="sharing"][value="manual"]').click()
  next()
  await Bun.sleep(0)
  expect(save.mock.calls).toEqual([["manual"]])
  expect(finish).toHaveBeenCalledTimes(1)
})

test("a failed sharing update preserves the selection for retry and blocks duplicate saves", async () => {
  save.mockRejectedValueOnce(new Error("Offline"))
  mount("manual")
  next()
  next()
  control('input[name="sharing"][value="disabled"]').click()
  expect(save).not.toHaveBeenCalled()
  next()
  next()
  await Bun.sleep(0)
  expect(save).toHaveBeenCalledTimes(1)
  expect(finish).not.toHaveBeenCalled()
  expect(host.querySelector('[role="alert"]')).not.toBeNull()
  next()
  await Bun.sleep(0)
  expect(save.mock.calls).toEqual([["disabled"], ["disabled"]])
  expect(finish).toHaveBeenCalledTimes(1)
})
