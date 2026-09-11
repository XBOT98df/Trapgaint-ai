import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/** public/boot-recovery.js is the only thing left running when the renderer's module graph fails
 *  to evaluate — render() never runs, #root stays empty, and the window is black with nothing on
 *  it. It is loaded as a classic script by the desktop index.html, so it is not part of any module
 *  graph and cannot be imported here; it is evaluated with its globals injected instead, which is
 *  also what makes the timers and the window listeners drivable. */
const source = readFileSync(join(import.meta.dir, "../../public/boot-recovery.js"), "utf8")

type BootEvent = { error?: unknown; message?: string; reason?: unknown }
type BootApi = { ok: () => void; fail: (error: unknown) => void }
type FakeWindow = {
  addEventListener: (type: string, handler: (event: BootEvent) => void) => void
  __ocBoot?: BootApi
}

function load(options?: { rootChildren?: number }) {
  document.body.innerHTML = ""
  const root = document.createElement("div")
  root.id = "root"
  for (let index = 0; index < (options?.rootChildren ?? 0); index += 1) {
    root.appendChild(document.createElement("span"))
  }
  document.body.appendChild(root)

  const timers: Array<{ delay: number; run: () => void }> = []
  const listeners = new Map<string, Array<(event: BootEvent) => void>>()
  const win: FakeWindow = {
    addEventListener(type, handler) {
      const list = listeners.get(type) ?? []
      list.push(handler)
      listeners.set(type, list)
    },
  }

  // oxlint-disable-next-line no-implied-eval -- the subject is a classic script, not a module: evaluating it with injected globals is the only way to reach it, and is what lets the timers and window listeners be driven here
  const evaluate = new Function("window", "document", "getComputedStyle", "navigator", "location", "setTimeout", source)
  evaluate(
    win,
    document,
    () => ({ getPropertyValue: () => "" }),
    {},
    { reload: () => {} },
    (run: () => void, delay: number) => timers.push({ delay, run }),
  )

  return {
    root,
    boot: () => win.__ocBoot as BootApi,
    emit(type: string, event: BootEvent) {
      for (const handler of listeners.get(type) ?? []) handler(event)
    },
    /** Run every pending timer registered for `delay`, the way the clock eventually would. */
    fire(delay: number) {
      const due = timers.filter((timer) => timer.delay === delay)
      for (const timer of due) timers.splice(timers.indexOf(timer), 1)
      for (const timer of due) timer.run()
    },
    overlay: () => document.getElementById("oc-boot-recovery"),
    banner: () => document.getElementById("oc-boot-slow"),
  }
}

const GRACE = 1200
const MOUNT_TIMEOUT = 12000

describe("boot recovery watchdog", () => {
  test("reports a boot error that left #root empty", () => {
    const app = load()
    app.emit("error", { error: new Error("Platform context must be used within a context provider") })
    app.fire(GRACE)

    const overlay = app.overlay()
    expect(overlay).not.toBeNull()
    expect(overlay?.textContent).toContain("Platform context must be used within a context provider")
    expect(overlay?.textContent).toContain("Reload window")
  })

  test("stays silent when the app rendered and the error was incidental", () => {
    const app = load({ rootChildren: 1 })
    app.emit("unhandledrejection", { reason: new Error("a fetch failed somewhere") })
    app.fire(GRACE)

    expect(app.overlay()).toBeNull()
    expect(app.banner()).toBeNull()
  })

  // The dev-mode failure: a module throws on an HMR re-execution long after a successful boot,
  // the tree is torn down and never rebuilt. An "only during startup" watchdog misses exactly this.
  test("still reports a failure that empties #root after the app already came up", () => {
    const app = load({ rootChildren: 1 })
    app.boot().ok()
    app.root.innerHTML = ""
    app.emit("error", { error: new Error("stale module blew up on reload") })
    app.fire(GRACE)

    expect(app.overlay()?.textContent).toContain("stale module blew up on reload")
  })

  test("reports a silent failure to mount once the timeout passes", () => {
    const app = load()
    app.fire(MOUNT_TIMEOUT)

    expect(app.overlay()?.textContent).toContain("did not finish starting")
  })

  test("offers a dismissible banner, not a takeover, when a rendered tree is merely slow", () => {
    const app = load({ rootChildren: 1 })
    app.fire(MOUNT_TIMEOUT)

    expect(app.overlay()).toBeNull()
    expect(app.banner()?.textContent).toContain("Still starting up")
    expect(app.root.childElementCount).toBe(1)
  })

  test("a mounted app disarms the timeout", () => {
    const app = load()
    app.boot().ok()
    app.fire(MOUNT_TIMEOUT)

    expect(app.overlay()).toBeNull()
    expect(app.banner()).toBeNull()
  })

  test("a later successful mount clears an overlay that was already shown", () => {
    const app = load()
    app.fire(MOUNT_TIMEOUT)
    expect(app.overlay()).not.toBeNull()

    app.boot().ok()
    expect(app.overlay()).toBeNull()
  })
})
