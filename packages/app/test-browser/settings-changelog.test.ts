import { beforeAll, expect, test } from "bun:test"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createComponent, render } from "solid-js/web"
import solid from "vite-plugin-solid"
import { dict } from "@/i18n/en"

const requests: string[] = []
const responses: Response[] = []

beforeAll(() => {
  // Compile the real disclosure and icon with Solid. Keep network and language bindings local to this suite.
  const transform = solid({ hot: false }).transform as (source: string, path: string) => Promise<{ code: string }>
  Bun.plugin({
    name: "test-settings-changelog",
    setup(build) {
      const compile = async (path: string) => {
        const result = await transform(await Bun.file(path).text(), path)
        return {
          loader: "ts" as const,
          contents: result.code
            .replace("@/context/language", "changelog-test:host")
            .replace("@/context/platform", "changelog-test:host")
            .replace("@trapgaint-ai/ui/icon", "changelog-test:icon"),
        }
      }
      build.onLoad({ filter: /[/\\]settings-changelog\.tsx$/ }, ({ path }) => compile(path))
      build.onLoad({ namespace: "changelog-test", filter: /^icon$/ }, () =>
        compile(Bun.resolveSync("@trapgaint-ai/ui/icon", import.meta.dir)),
      )
      build.onLoad({ namespace: "changelog-test", filter: /^host$/ }, () => ({
        loader: "object",
        exports: {
          useLanguage: () => ({ t: (key: keyof typeof dict) => dict[key], intl: () => "en-US" }),
          usePlatform: () => ({
            fetch: async (url: string) => {
              requests.push(url)
              return responses.shift()
            },
          }),
        },
      }))
    },
  })
})

test("opening the changelog starts refreshes, supports retry and shows new releases without leaving settings", async () => {
  const { SettingsChangelog } = await import("@/components/settings-changelog")
  const client = new QueryClient({ defaultOptions: { queries: { refetchOnMount: false } } })
  const host = document.createElement("div")
  document.body.append(host)
  const dispose = render(
    () =>
      createComponent(QueryClientProvider, {
        client,
        get children() {
          return createComponent(SettingsChangelog, {})
        },
      }),
    host,
  )
  const toggle = host.querySelector<HTMLButtonElement>('[data-action="settings-changelog"]')!
  const waitFor = async (selector: string) => {
    const deadline = Date.now() + 1000
    while (!host.querySelector(selector) && Date.now() < deadline) await Bun.sleep(5)
    expect(host.querySelector(selector)).toBeTruthy()
  }
  const stable = { tag: "v1.1.2", notes: "Change <img src=x>" }
  const preview = { tag: "v1.2.0-beta", notes: "New preview", prerelease: true, published: "2026-12-13T11:20:48Z" }
  responses.push(
    new Response(null, { status: 503 }),
    Response.json({ releases: [stable] }),
    Response.json({ releases: [preview, stable] }),
  )
  try {
    expect(requests).toHaveLength(0)
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    toggle.click()
    expect(host.textContent).toContain(dict["common.loading"])
    await waitFor('[role="alert"] button')
    expect(requests).toEqual(["https://trapgaint.bond/changelog.json"])
    host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click()
    await waitFor("article")
    expect(host.textContent).toContain(stable.notes)
    expect(host.querySelector("img, a")).toBeNull()
    const query = client.getQueryCache().find({ queryKey: ["changelog"] })!
    expect(query.options).toMatchObject({ refetchInterval: 300000 })
    toggle.click()
    expect(query.getObserversCount()).toBe(0)
    expect(host.querySelector("article")).toBeNull()
    toggle.click()
    await waitFor("article time")
    expect(requests).toHaveLength(3)
    expect(host.querySelectorAll("article")).toHaveLength(2)
    expect(host.querySelector("article")?.textContent).toContain(dict["settings.updates.changelog.prerelease"])
    expect(host.querySelector("time")?.getAttribute("datetime")).toBe(preview.published)
  } finally {
    dispose()
    client.clear()
    host.remove()
  }
})
