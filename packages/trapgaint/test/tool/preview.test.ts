import { describe, expect, test } from "bun:test"
import { Page, type Surface } from "../../src/tool/preview/page"
import { PreviewDom } from "../../src/tool/preview/dom"

/**
 * `Page` and `dom` against a fake `Surface`.
 *
 * The seam is the point: everything the tools do is CDP calls in and CDP events
 * out, so a fake that records the calls and replays the events exercises the same
 * code the headless-Chromium and Electron backends run. No browser is launched.
 */

type Handler = (params: any) => void
/**
 * What a fake reply may be: the value to return, or a function of the params that
 * computes it. Spelling that as a union would collapse to `unknown`, so the
 * function form is documented here rather than in the type.
 */
type Reply = unknown

function fake(replies: Record<string, Reply> = {}) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const handlers = new Map<string, Set<Handler>>()
  const surface: Surface = {
    // Typed as the interface does — generic in the result — so the fake is
    // substitutable for a real connection rather than only close to one.
    send: async <T = any>(method: string, params?: Record<string, unknown>) => {
      calls.push({ method, params: params ?? {} })
      const reply = replies[method]
      const value = typeof reply === "function" ? (reply as (p: any) => unknown)(params ?? {}) : (reply ?? {})
      return value as T
    },
    on: (method, handler) => {
      const set = handlers.get(method) ?? new Set<Handler>()
      set.add(handler)
      handlers.set(method, set)
      return () => {
        handlers.get(method)?.delete(handler)
      }
    },
  }
  return {
    surface,
    calls,
    methods: () => calls.map((call) => call.method),
    sent: (method: string) => calls.filter((call) => call.method === method).map((call) => call.params),
    emit: (method: string, params: unknown) => {
      for (const handler of Array.from(handlers.get(method) ?? [])) handler(params)
    },
  }
}

/** `Runtime.evaluate` returning a by-value result, which is how `dom` reads the page. */
const evaluates = (value: unknown) => ({ result: { type: typeof value, value } })

describe("Page", () => {
  test("enables every domain it later listens on", async () => {
    const driver = fake()
    await Page.open(driver.surface)
    expect(driver.methods()).toEqual([
      "Runtime.enable",
      "Log.enable",
      "Page.enable",
      "Network.enable",
      "DOM.enable",
      "CSS.enable",
    ])
  })

  test("records console calls, browser log entries and uncaught exceptions", async () => {
    const driver = fake()
    const page = await Page.open(driver.surface)
    driver.emit("Runtime.consoleAPICalled", {
      type: "log",
      args: [
        { type: "string", value: "hello" },
        { type: "number", value: 42 },
      ],
      stackTrace: { callFrames: [{ url: "http://localhost:3000/app.js", lineNumber: 11 }] },
    })
    driver.emit("Log.entryAdded", { entry: { level: "warning", text: "a subresource failed" } })
    driver.emit("Runtime.exceptionThrown", { exceptionDetails: { exception: { description: "TypeError: nope" } } })

    expect(page.logs().map((entry) => `${entry.level} ${entry.text}`)).toEqual([
      "log hello 42",
      "warn a subresource failed",
      "error TypeError: nope",
    ])
    expect(page.logs()[0]?.url).toBe("http://localhost:3000/app.js")
    expect(page.logs()[0]?.line).toBe(11)
    // "warn" is a floor, not an equality test: an error is worse than a warning
    // and a caller asking for warnings wants to be told about it.
    expect(page.logs({ level: "warn" }).map((entry) => entry.level)).toEqual(["warn", "error"])
    expect(page.logs({ level: "error" })).toHaveLength(1)
  })

  test("dispose stops recording", async () => {
    const driver = fake()
    const page = await Page.open(driver.surface)
    page.dispose()
    driver.emit("Log.entryAdded", { entry: { level: "error", text: "after dispose" } })
    expect(page.logs()).toEqual([])
  })
})

describe("Page network", () => {
  const traffic = (page: Page, driver: ReturnType<typeof fake>) => {
    driver.emit("Network.requestWillBeSent", { requestId: "1", request: { method: "GET", url: "/ok" } })
    driver.emit("Network.responseReceived", { requestId: "1", response: { status: 200, mimeType: "text/html" } })
    driver.emit("Network.requestWillBeSent", { requestId: "2", request: { method: "POST", url: "/api/save" } })
    driver.emit("Network.responseReceived", { requestId: "2", response: { status: 500, statusText: "Oops" } })
    driver.emit("Network.requestWillBeSent", { requestId: "3", request: { method: "GET", url: "/gone" } })
    driver.emit("Network.loadingFailed", { requestId: "3", errorText: "net::ERR_CONNECTION_REFUSED" })
    return page
  }

  test("failedOnly keeps 4xx and 5xx as well as transport failures", async () => {
    const driver = fake()
    const page = traffic(await Page.open(driver.surface), driver)
    expect(page.network()).toHaveLength(3)
    expect(page.network({ failedOnly: true }).map((entry) => entry.url)).toEqual(["/api/save", "/gone"])
    expect(page.network({ failedOnly: true })[1]?.failure).toBe("net::ERR_CONNECTION_REFUSED")
  })

  test("responseBody decodes base64 and refuses an id the page never saw", async () => {
    const driver = fake({ "Network.getResponseBody": { body: btoa('{"ok":true}'), base64Encoded: true } })
    const page = traffic(await Page.open(driver.surface), driver)
    expect(await page.responseBody("1")).toBe('{"ok":true}')
    await expect(page.responseBody("nope")).rejects.toThrow('No request "nope" was recorded for this page')
  })
})

describe("Page emulation", () => {
  test("a phone-sized viewport emulates the device, not just the box", async () => {
    const driver = fake()
    const page = await Page.open(driver.surface)
    const applied = await page.resize({ width: 375, height: 812 })

    expect(applied).toEqual({ width: 375, height: 812, mobile: true, deviceScaleFactor: 3 })
    expect(page.viewport).toEqual(applied)
    expect(driver.sent("Emulation.setTouchEmulationEnabled")[0]).toEqual({ enabled: true, maxTouchPoints: 5 })
    expect(String(driver.sent("Emulation.setUserAgentOverride")[0]?.userAgent)).toContain("Android")
  })

  test("768 and wider stays a desktop", async () => {
    const driver = fake()
    const page = await Page.open(driver.surface)
    const applied = await page.resize({ width: 768, height: 1024 })

    expect(applied.mobile).toBe(false)
    expect(applied.deviceScaleFactor).toBe(1)
    expect(driver.sent("Emulation.setUserAgentOverride")[0]).toEqual({ userAgent: "" })
  })

  test("clearViewport drops the override and leaves the colour scheme alone", async () => {
    const driver = fake()
    const page = await Page.open(driver.surface)
    await page.resize({ width: 375, height: 812 })
    await page.setColorScheme("dark")
    await page.clearViewport()

    expect(page.viewport).toBeUndefined()
    expect(page.colorScheme).toBe("dark")
    expect(driver.methods()).toContain("Emulation.clearDeviceMetricsOverride")
    expect(driver.sent("Emulation.setEmulatedMedia")[0]).toEqual({
      features: [{ name: "prefers-color-scheme", value: "dark" }],
    })
  })

  test("a scaled screenshot clips instead of resizing the viewport under test", async () => {
    const driver = fake({
      "Page.getLayoutMetrics": { cssLayoutViewport: { clientWidth: 800, clientHeight: 600 } },
      "Page.captureScreenshot": { data: "jpeg" },
    })
    const page = await Page.open(driver.surface)
    await page.resize({ width: 375, height: 812 })
    expect(await page.screenshot(0.5)).toBe("jpeg")

    expect(driver.sent("Page.captureScreenshot")[0]?.clip).toEqual({ x: 0, y: 0, width: 800, height: 600, scale: 0.5 })
    expect(page.viewport?.width).toBe(375)
  })
})

describe("Page evaluate and navigate", () => {
  test("an expression that throws fails the call instead of reading as no result", async () => {
    const driver = fake({
      "Runtime.evaluate": { exceptionDetails: { exception: { description: "ReferenceError: x is not defined" } } },
    })
    const page = await Page.open(driver.surface)
    await expect(page.evaluate("x")).rejects.toThrow("ReferenceError: x is not defined")
  })

  test("undefined comes back as undefined, and a value comes back by value", async () => {
    const nothing = fake({ "Runtime.evaluate": { result: { type: "undefined" } } })
    expect(await (await Page.open(nothing.surface)).evaluate("void 0")).toBeUndefined()

    const value = fake({ "Runtime.evaluate": evaluates({ count: 2 }) })
    expect(await (await Page.open(value.surface)).evaluate("state")).toEqual({ count: 2 })
  })

  test("navigate reports the browser's own reason for not loading", async () => {
    const driver = fake({ "Page.navigate": { errorText: "net::ERR_CONNECTION_REFUSED" } })
    const page = await Page.open(driver.surface)
    await expect(page.navigate("http://localhost:3000")).rejects.toThrow(
      "Could not load http://localhost:3000: net::ERR_CONNECTION_REFUSED",
    )
  })

  test("navigate resolves on the load event", async () => {
    const driver = fake()
    const page = await Page.open(driver.surface)
    const settled = page.navigate("http://localhost:3000")
    driver.emit("Page.loadEventFired", {})
    await settled
    expect(driver.sent("Page.navigate")[0]).toEqual({ url: "http://localhost:3000" })
  })
})

/** The sentinel `dom.ts` returns for a selector that matched nothing. */
const NOT_FOUND = "__trapgaint_not_found__"

describe("dom click", () => {
  const box = { x: 10, y: 20, width: 100, height: 40 }

  test("clicks the centre with real mouse events", async () => {
    const driver = fake({ "Runtime.evaluate": evaluates(box) })
    const page = await Page.open(driver.surface)
    expect(await PreviewDom.click(page, "button.primary")).toEqual({ x: 60, y: 40 })

    const dispatched = driver.sent("Input.dispatchMouseEvent")
    expect(dispatched.map((event) => event.type)).toEqual(["mouseMoved", "mousePressed", "mouseReleased"])
    expect(dispatched[1]).toMatchObject({ x: 60, y: 40, button: "left", clickCount: 1 })
  })

  test("a double click sends both clicks, with the counts a browser would send", async () => {
    const driver = fake({ "Runtime.evaluate": evaluates(box) })
    const page = await Page.open(driver.surface)
    await PreviewDom.click(page, "button.primary", true)

    expect(driver.sent("Input.dispatchMouseEvent").map((event) => event.clickCount)).toEqual([undefined, 1, 1, 2, 2])
  })

  test("a selector that matches nothing says so instead of clicking somewhere", async () => {
    const driver = fake({ "Runtime.evaluate": evaluates(NOT_FOUND) })
    const page = await Page.open(driver.surface)
    await expect(PreviewDom.click(page, ".missing")).rejects.toThrow("No element matches .missing")
    expect(driver.sent("Input.dispatchMouseEvent")).toEqual([])
  })

  test("a zero-sized match is reported rather than clicked at its corner", async () => {
    const driver = fake({ "Runtime.evaluate": evaluates({ x: 0, y: 0, width: 0, height: 0 }) })
    const page = await Page.open(driver.surface)
    await expect(PreviewDom.click(page, "#hidden")).rejects.toThrow("matched an element with no size")
  })
})

describe("dom fill and inspect", () => {
  test("returns the tag it filled", async () => {
    const driver = fake({ "Runtime.evaluate": evaluates({ ok: true, tag: "textarea" }) })
    const page = await Page.open(driver.surface)
    expect(await PreviewDom.fill(page, "#notes", "hello")).toBe("textarea")
  })

  test("a select with no matching option lists the values there were", async () => {
    const driver = fake({
      "Runtime.evaluate": evaluates({ ok: false, reason: "no option matched", options: ["eur", "usd"] }),
    })
    const page = await Page.open(driver.surface)
    await expect(PreviewDom.fill(page, "#currency", "gbp")).rejects.toThrow(
      "Could not fill #currency: no option matched. Available values: eur, usd.",
    )
  })

  test("inspect reports computed styles and how many elements matched", async () => {
    const inspected = {
      tagName: "button",
      id: "save",
      className: "primary",
      text: "Save",
      box: { x: 0, y: 0, width: 80, height: 32 },
      styles: { color: "rgb(255, 255, 255)", "background-color": "rgb(0, 0, 0)" },
      count: 3,
    }
    const driver = fake({ "Runtime.evaluate": evaluates(inspected) })
    const page = await Page.open(driver.surface)
    expect(await PreviewDom.inspect(page, "button.primary", ["color", "background-color"])).toEqual(inspected)
    expect(String(driver.sent("Runtime.evaluate").at(-1)?.expression)).toContain('["color","background-color"]')
  })
})

describe("dom snapshot", () => {
  test("drops presentational nodes and indents what is left", async () => {
    const driver = fake({
      "Accessibility.getFullAXTree": {
        nodes: [
          { nodeId: "1", role: { value: "RootWebArea" }, name: { value: "Todos" }, childIds: ["2", "3"] },
          { nodeId: "2", role: { value: "generic" }, childIds: ["4"] },
          { nodeId: "3", role: { value: "none" }, ignored: true },
          { nodeId: "4", role: { value: "button" }, name: { value: "Add" } },
          { nodeId: "5", role: { value: "textbox" }, name: { value: "Title" }, value: { value: "Buy milk" } },
        ],
      },
    })
    const page = await Page.open(driver.surface)

    // A `generic` wrapper contributes no line but does not flatten its child either.
    expect(await PreviewDom.snapshot(page)).toBe(
      ['- RootWebArea "Todos" [uid=1]', '  - button "Add" [uid=4]'].join("\n"),
    )
    expect(driver.methods()).toContain("Accessibility.enable")
  })

  test("a page with no tree says so rather than returning an empty string", async () => {
    const driver = fake({ "Accessibility.getFullAXTree": { nodes: [] } })
    const page = await Page.open(driver.surface)
    expect(await PreviewDom.snapshot(page)).toBe("(the page exposes no accessibility tree)")
  })
})
