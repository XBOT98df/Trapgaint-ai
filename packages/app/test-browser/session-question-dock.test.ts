import { afterEach, beforeAll, expect, mock, test } from "bun:test"
import { fileURLToPath } from "node:url"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createComponent, render } from "solid-js/web"
import { createStore } from "solid-js/store"
import solid from "vite-plugin-solid"
import type { PermissionRequest, QuestionInfo, QuestionRequest, ToolPart } from "@trapgaint-ai/sdk/v2"
import type { SessionComposerRegionController } from "@/pages/session/composer/session-composer-region-controller"

const host = document.createElement("div")
const toast = mock(() => {})
const reply = mock(async (_input: unknown) => {})
const reject = mock(async (_input: unknown) => {})
const stop = mock(async (_id: string) => {})
const decide = mock((_choice: string) => {})
const [data, set] = createStore({
  question: {} as Record<string, QuestionRequest[]>,
  part: {} as Record<string, ToolPart[]>,
  approval: undefined as PermissionRequest | undefined,
})
const item: QuestionInfo = {
  header: "Select",
  question: "Which route?",
  options: [{ label: "Train", description: "Take the train" }],
}
let dispose: VoidFunction | undefined
let region: typeof import("@/pages/session/composer/session-composer-region").SessionComposerRegion

beforeAll(async () => {
  // Apply the app's Solid transform to the real docks and native controls. Scope
  // the host adapters to these components so other browser suites keep their providers.
  const transform = solid({ hot: false }).transform as (code: string, path: string) => Promise<{ code: string }>
  Bun.plugin({
    name: "test-session-question-dock",
    setup(build) {
      const compile = async (path: string) => {
        const result = await transform(await Bun.file(path).text(), path)
        return {
          loader: "ts" as const,
          contents: result.code
            .replace(/@\/(?:context\/(?:language|sdk|sync|settings)|utils\/toast)/g, "question-test:host")
            .replace(/@\/pages\/session\/composer\/session-(?:followup|revert|todo)-dock/g, "question-test:host")
            .replace(
              /@trapgaint-ai\/(?:ui|session-ui)\/(dock-prompt|dock-surface|icon-button|icon|button)"/g,
              'question-control:$1"',
            )
            .replace('"./icon"', '"question-control:icon"'),
        }
      }
      build.onLoad({ filter: /[/\\]session-(?:question-dock|permission-dock|composer-region)\.tsx$/ }, ({ path }) =>
        compile(path),
      )
      build.onLoad({ namespace: "question-control", filter: /.*/ }, ({ path }) => {
        const pkg = path === "dock-prompt" ? "session-ui" : "ui"
        return compile(fileURLToPath(import.meta.resolve("@trapgaint-ai/" + pkg + "/" + path)))
      })
      build.onLoad({ namespace: "question-test", filter: /^host$/ }, () => ({
        loader: "object",
        exports: {
          useSDK: () => () => ({ scope: "test", api: { question: { reply, reject } } }),
          useSync: () => () => ({ data, set }),
          useLanguage: () => ({ t: (key: string) => key }),
          useSettings: () => ({ general: { newLayoutDesigns: () => true } }),
          showToast: toast,
          SessionFollowupDock: () => null,
          SessionRevertDock: () => null,
          SessionTodoDock: () => null,
        },
      }))
    },
  })
  const { SessionComposerRegion } = await import("@/pages/session/composer/session-composer-region")
  region = SessionComposerRegion
})

function mount(questions: QuestionInfo[], id = "q1", sessionID = "session") {
  const request = { id, sessionID: "session", questions }
  set("question", "session", [request])
  const controller = {
    centered: () => true,
    setDockRef: () => {},
    onResponseSubmit: () => {},
    showComposer: () => false,
    promptReady: () => true,
    child: () => false,
    state: {
      questionRequest: () => data.question.session?.[0],
      permissionRequest: () => data.approval,
      permissionResponding: () => false,
      decide,
    },
  } as unknown as SessionComposerRegionController
  const client = new QueryClient()
  const editor = document.createElement("input")
  editor.dataset.component = "prompt-input"
  document.body.append(host)
  const unmount = render(
    () =>
      createComponent(QueryClientProvider, {
        client,
        get children() {
          return createComponent(region, {
            controller,
            sessionID,
            promptInput: editor,
            focusInput: () => editor.focus(),
            onStop: stop,
          })
        },
      }),
    host,
  )
  dispose = () => {
    unmount()
    client.clear()
  }
  return editor
}

afterEach(() => {
  set("approval", undefined)
  set("part", "msg", [])
  set("question", "session", [])
  dispose?.()
  host.remove()
  for (const fn of [toast, reply, reject, stop, decide]) fn.mockClear()
})

function button(selector: string) {
  const result = host.querySelector<HTMLButtonElement>(selector)
  if (!result) throw new Error("Missing " + selector)
  return result
}

const submit = () => button('[data-slot="question-footer-actions"] button:last-child')
const select = () => button('button[data-slot="question-option"]:not([data-custom])').click()
const custom = () => button('button[data-custom="true"]').click()
function type(value: string) {
  const input = host.querySelector("textarea")
  if (!input) throw new Error("Missing answer editor")
  input.value = value
  input.dispatchEvent(new Event("input", { bubbles: true }))
  return input
}
function key(el: HTMLElement, flags: KeyboardEventInit = {}) {
  el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...flags }))
}

const pending: ToolPart = {
  id: "part",
  sessionID: "session",
  messageID: "msg",
  callID: "call",
  type: "tool",
  tool: "question",
  state: {
    status: "completed",
    input: {},
    output: "",
    title: "",
    time: { start: 1, end: 2 },
    metadata: { pending: true, requestID: "q1" },
  },
}
const toggle = '[aria-label="workbench.chat.followUp"]'

test("a background question can yield to the usual composer without losing its draft or answering", async () => {
  const editor = mount([item])
  set("question", "session", 0, "tool", { messageID: "msg", callID: "call" })
  expect(host.querySelector(toggle)).toBeNull()
  custom()
  type("By train")
  set("part", "msg", [pending])
  button(toggle).click()
  await Bun.sleep(0)
  expect(document.activeElement).toBe(editor)
  expect(host.querySelector('[data-slot="question-followup"]')?.textContent).toContain(item.question)
  expect(host.querySelector('[data-kind="question"]')).toBeNull()
  expect(button('[data-icon="stop"]').disabled).toBe(false)
  expect(data.question.session[0]?.id).toBe("q1")
  expect(reply).not.toHaveBeenCalled()
  expect(reject).not.toHaveBeenCalled()
  set("approval", { id: "perm", sessionID: "session", permission: "bash", patterns: ["pwd"], always: [], metadata: {} })
  expect(host.contains(editor)).toBe(false)
  expect(host.querySelector('[data-kind="permission"]')).not.toBeNull()
  expect(host.querySelector('[data-slot="question-followup"]')).toBeNull()
  set("approval", undefined)
  expect(host.contains(editor)).toBe(true)
  button('[data-slot="question-followup"] button').click()
  expect(host.contains(editor)).toBe(false)
  expect(button('[data-custom="true"]').textContent).toContain("By train")
  submit().click()
  await Bun.sleep(0)
  expect(reply).toHaveBeenCalledWith({ sessionID: "session", requestID: "q1", answers: [["By train"]] })
})

test("a blocking plan or an unrelated tool request cannot unlock the composer", () => {
  mount([item])
  set("question", "session", 0, "tool", { messageID: "msg", callID: "call" })
  set("part", "msg", [{ ...pending, tool: "plan_exit" }])
  expect(host.querySelector(toggle)).toBeNull()
  set("part", "msg", [{ ...pending, callID: "stale" }])
  expect(host.querySelector(toggle)).toBeNull()
  set("part", "msg", [pending])
  expect(host.querySelector(toggle)).not.toBeNull()
  set("question", "session", 0, "id", "q2")
  expect(host.querySelector(toggle)).toBeNull()
})

test("a nested session question never enables sending to the parent session", () => {
  mount([item], "q1", "parent")
  set("question", "session", 0, "tool", { messageID: "msg", callID: "call" })
  set("part", "msg", [pending])
  expect(host.querySelector(toggle)).toBeNull()
})

test("a mode decision needs a real option, even via the keyboard shortcut", async () => {
  mount([{ ...item, custom: false }])
  expect(host.querySelector('[data-custom="true"]')).toBeNull()
  expect(submit().disabled).toBe(true)
  key(button('[role="radio"]'), { ctrlKey: true })
  await Bun.sleep(0)
  expect(reply).not.toHaveBeenCalled()
  select()
  submit().click()
  await Bun.sleep(0)
  expect(reply).toHaveBeenCalledWith({ sessionID: "session", requestID: "q1", answers: [["Train"]] })
  expect(data.question.session).toEqual([])
})

test("Enter sends text once after composition, releasing the dock without a stream event", async () => {
  mount([item])
  custom()
  const input = type("  ")
  key(input)
  expect(submit().disabled).toBe(true)
  type("  東京  ")
  key(input, { isComposing: true })
  key(input, { shiftKey: true })
  await Bun.sleep(0)
  expect(reply).not.toHaveBeenCalled()
  expect(host.querySelector("textarea")).toBe(input)
  key(input)
  key(input)
  await Bun.sleep(0)
  expect(reply).toHaveBeenCalledTimes(1)
  expect(reply).toHaveBeenCalledWith({ sessionID: "session", requestID: "q1", answers: [["東京"]] })
  expect(host.querySelector('[data-kind="question"]')).toBeNull()
})

test("a skipped tab is revisited and custom edits preserve matching multiselect choices", async () => {
  mount([item, { ...item, multiple: true }])
  button('[data-slot="question-progress-segment"]:last-child').click()
  select()
  custom()
  type("Train")
  type("Train and bus")
  submit().click()
  expect(reply).not.toHaveBeenCalled()
  expect(submit().disabled).toBe(true)
  select()
  submit().click()
  submit().click()
  await Bun.sleep(0)
  expect(reply).toHaveBeenCalledWith({
    sessionID: "session",
    requestID: "q1",
    answers: [["Train"], ["Train", "Train and bus"]],
  })
})

test("an approval takes priority without discarding a typed answer, and Stop cannot answer either request", async () => {
  mount([item])
  custom()
  type("Keep this answer")
  set("approval", { id: "perm", sessionID: "session", permission: "bash", patterns: ["pwd"], always: [], metadata: {} })
  expect(host.querySelector('[data-kind="question"]')).toBeNull()
  expect(host.querySelectorAll('[data-slot="permission-footer-actions"] button')).toHaveLength(3)
  button('[data-icon="stop"]').click()
  await Bun.sleep(0)
  expect(stop).toHaveBeenCalledWith("session")
  expect(decide).not.toHaveBeenCalled()
  expect(reply).not.toHaveBeenCalled()
  expect(reject).not.toHaveBeenCalled()
  set("approval", undefined)
  expect(button('[data-custom="true"]').textContent).toContain("Keep this answer")
  expect(button('[data-icon="stop"]').disabled).toBe(false)
})

test("a failed delivery retains the answer for retry and an unrelated 404 cannot remove it", async () => {
  reply.mockRejectedValueOnce(new Error("Offline"))
  reply.mockRejectedValueOnce({ _tag: "QuestionNotFoundError", requestID: "other" })
  mount([item])
  custom()
  type("By bike")
  submit().click()
  await Bun.sleep(0)
  expect(toast).toHaveBeenCalledTimes(1)
  expect(host.querySelector("textarea")?.value).toBe("By bike")
  submit().click()
  await Bun.sleep(0)
  expect(submit().disabled).toBe(false)
  submit().click()
  await Bun.sleep(0)
  expect(reply).toHaveBeenCalledTimes(3)
  expect(data.question.session).toEqual([])
})

test("dismiss clears only an expired request, preserving the next one", async () => {
  const body = { _tag: "QuestionNotFoundError", requestID: "q1" }
  reject.mockRejectedValueOnce(new Error("Gone", { cause: { body, status: 404 } }))
  mount([item])
  set("question", "session", 1, { id: "q2", sessionID: "session", questions: [item] })
  button('[data-slot="question-footer"] > button').click()
  await Bun.sleep(0)
  expect(reject).toHaveBeenCalledWith({ sessionID: "session", requestID: "q1" })
  expect(data.question.session.map((x) => x.id)).toEqual(["q2"])
  expect(reply).not.toHaveBeenCalled()
})
