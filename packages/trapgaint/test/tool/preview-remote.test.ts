import { describe, expect, test } from "bun:test"
import { PreviewRemote } from "../../src/tool/preview/remote-backend"

/**
 * The desktop backend against a fake channel.
 *
 * What matters here is what the process boundary adds: correlating replies to
 * calls, routing events to the right view, and failing everything in flight when
 * the window goes away. `Page` itself is covered in `preview.test.ts` against a
 * fake `Surface`, so nothing below re-tests CDP behaviour.
 */

function channel() {
  const posted: PreviewRemote.Command[] = []
  let deliver: ((reply: PreviewRemote.Reply) => void) | undefined
  const fake: PreviewRemote.Channel = {
    post: (command) => {
      posted.push(command)
    },
    on: (handler) => {
      deliver = handler
    },
  }
  return {
    channel: fake,
    posted,
    reply: (reply: PreviewRemote.Reply) => deliver?.(reply),
    /** Answers every `send` still outstanding, which is what `Page.open` waits on. */
    answerAll: (value: unknown = {}) => {
      for (const command of posted) {
        if (command.kind === "send") deliver?.({ kind: "result", call: command.call, value })
      }
    },
    last: () => posted[posted.length - 1],
  }
}

/** Opens a view the way the host would, and hands back the page the tools drive. */
async function opened(driver: ReturnType<typeof channel>, view = "v1") {
  const backend = PreviewRemote.make(driver.channel, { timeoutMs: 500 })
  // A field rather than a `let`, because it is written from a callback the loop
  // below cannot see into.
  const state = { done: false }
  const settled = backend.open({ origin: "http://localhost:3000" }).finally(() => {
    state.done = true
  })
  driver.reply({ kind: "result", call: 1, value: { view } })
  // `Page.open` enables six domains one after another, so each has to be answered
  // as it arrives rather than all at once.
  for (let step = 0; step < 50 && !state.done; step += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    driver.answerAll()
  }
  return { backend, page: await settled }
}

describe("PreviewRemote", () => {
  test("opens a view and asks it to enable the same domains as any other backend", async () => {
    const driver = channel()
    const { page } = await opened(driver)

    expect(driver.posted[0]).toEqual({ kind: "open", call: 1, origin: "http://localhost:3000" })
    expect(driver.posted.filter((command) => command.kind === "send").map((command) => command.method)).toEqual([
      "Runtime.enable",
      "Log.enable",
      "Page.enable",
      "Network.enable",
      "DOM.enable",
      "CSS.enable",
    ])
    expect(page.page.logs()).toEqual([])
  })

  test("events for the view reach the page, and events for another view do not", async () => {
    const driver = channel()
    const { page } = await opened(driver, "v7")

    driver.reply({
      kind: "event",
      view: "v7",
      method: "Log.entryAdded",
      params: { entry: { level: "error", text: "boom" } },
    })
    driver.reply({
      kind: "event",
      view: "v9",
      method: "Log.entryAdded",
      params: { entry: { level: "error", text: "someone else" } },
    })

    expect(page.page.logs().map((entry) => entry.text)).toEqual(["boom"])
  })

  test("a failed reply carries the method that failed", async () => {
    const driver = channel()
    const { page } = await opened(driver)
    const pending = page.page.evaluate("state")
    const call = driver.last()
    driver.reply({ kind: "failed", call: call.call, message: "Runtime agent is not enabled" })

    await expect(pending).rejects.toThrow("Runtime.evaluate failed: Runtime agent is not enabled")
  })
})

describe("PreviewRemote when the window goes", () => {
  test("everything in flight fails immediately instead of waiting out its timeout", async () => {
    const driver = channel()
    const { page } = await opened(driver)
    const pending = page.page.screenshot()

    driver.reply({ kind: "gone", view: "v1", reason: "the preview window was closed" })

    await expect(pending).rejects.toThrow("The preview window is gone: the preview window was closed.")
  })

  test("later calls say the window is gone rather than timing out too", async () => {
    const driver = channel()
    const { page } = await opened(driver)
    driver.reply({ kind: "gone", view: "v1", reason: "the debugger detached (target closed)" })

    await expect(page.page.screenshot()).rejects.toThrow(
      "Cannot call Page.captureScreenshot: the preview window is gone (the debugger detached (target closed)).",
    )
  })

  test("dispose closes the view, and closing a view the window already lost posts nothing", async () => {
    const alive = channel()
    const first = await opened(alive)
    await first.page.dispose()
    expect(alive.last()).toEqual({ kind: "close", call: alive.last().call, view: "v1" })

    const lost = channel()
    const second = await opened(lost)
    lost.reply({ kind: "gone", view: "v1", reason: "the page was destroyed" })
    const before = lost.posted.length
    await second.page.dispose()
    expect(lost.posted).toHaveLength(before)
  })

  test("a call with no answer fails on the timeout, naming the method", async () => {
    const driver = channel()
    const { page } = await opened(driver)
    await expect(page.page.screenshot()).rejects.toThrow("Page.captureScreenshot failed: no response after 500 ms")
  })
})
