import { expect, test } from "bun:test"
import type { Session } from "@trapgaint-ai/sdk/v2/client"
import { createMemo, createSignal, For, Show } from "solid-js"
import { createComponent, render } from "solid-js/web"
import { pathKey } from "@/utils/path-key"

/**
 * The sidebar's group list, in the two shapes it can be iterated in. A streaming session
 * emits `session.updated` continuously, and each one rebuilds the grouping — so whichever
 * shape the column uses decides whether one session's title change repaints one row or the
 * whole list. Re-creating a row restarts its title typewriter, which is the visible flicker.
 */
type Group = { directory: string; name: string; sessions: Session[] }

const session = (id: string, title: string, directory = "/repo"): Session =>
  ({
    id,
    slug: id,
    projectID: "p",
    directory,
    title,
    version: "",
    time: { created: 1, updated: 1 },
  }) as unknown as Session

/** `projectGroups()` from new-sidebar.tsx: fresh group objects on every recompute. */
const grouping = (sessions: () => Session[], directories: string[]) =>
  createMemo(() => {
    const groups = new Map<string, Group>(
      directories.map((directory) => [pathKey(directory), { directory, name: directory, sessions: [] }]),
    )
    for (const item of sessions()) {
      const group = groups.get(pathKey(item.directory))
      if (!group) continue
      group.sessions.push(item)
    }
    return [...groups.values()]
  })

const row = (item: Session) => {
  const element = document.createElement("button")
  element.dataset.sessionId = item.id
  element.textContent = item.title ?? ""
  return element
}

const groupBox = (group: () => Group) => {
  const box = document.createElement("div")
  box.dataset.group = group().directory
  return [
    box,
    createComponent(For, {
      get each() {
        return group().sessions
      },
      children: row,
    }),
  ]
}

const mount = (children: () => unknown) => {
  const host = document.createElement("div")
  document.body.append(host)
  const dispose = render(() => children() as never, host)
  return {
    dispose: () => {
      dispose()
      host.remove()
    },
    groups: () => [...host.querySelectorAll<HTMLElement>("[data-group]")],
    rows: () => [...host.querySelectorAll<HTMLElement>("[data-session-id]")],
  }
}

const scenario = () => {
  const [sessions, setSessions] = createSignal([session("a", "first"), session("b", "second")])
  return { sessions, setSessions, groups: grouping(sessions, ["/repo"]) }
}

/** One session's title changes, the way a streaming session's does. */
const retitle = (setSessions: (next: Session[]) => void, sessions: () => Session[]) =>
  setSessions(sessions().map((item) => (item.id === "a" ? session("a", "first (renamed)") : item)))

test("iterating the group objects re-creates every row when one session updates", () => {
  const { sessions, setSessions, groups } = scenario()
  const view = mount(() =>
    createComponent(For, {
      get each() {
        return groups()
      },
      children: (group: Group) => groupBox(() => group),
    }),
  )

  const beforeGroups = view.groups()
  const beforeRows = view.rows()
  expect(beforeRows.map((element) => element.textContent)).toEqual(["first", "second"])

  retitle(setSessions, sessions)

  // This is the defect the keyed shape below fixes: `For` keys by reference, the memo hands
  // it a brand-new group object, so the group and both rows are torn down and rebuilt —
  // including the row nobody touched.
  expect(view.groups()[0]).not.toBe(beforeGroups[0])
  expect(view.rows()[1]).not.toBe(beforeRows[1])
  view.dispose()
})

test("iterating the group keys keeps the group and the untouched rows alive", () => {
  const { sessions, setSessions, groups } = scenario()
  const keys = createMemo(() => groups().map((group) => pathKey(group.directory)))
  const byKey = createMemo(() => new Map(groups().map((group) => [pathKey(group.directory), group] as const)))

  const view = mount(() =>
    createComponent(For, {
      get each() {
        return keys()
      },
      children: (key: string) => {
        const entry = createMemo(() => byKey().get(key))
        return createComponent(Show, {
          get when() {
            return entry()
          },
          children: (group: () => Group) => groupBox(group),
        })
      },
    }),
  )

  const beforeGroups = view.groups()
  const beforeRows = view.rows()
  expect(beforeRows.map((element) => element.textContent)).toEqual(["first", "second"])

  retitle(setSessions, sessions)

  expect(view.groups()[0]).toBe(beforeGroups[0])
  // Only the session that actually changed loses its row; the other keeps its node, so its
  // title animation is never restarted.
  expect(view.rows()[1]).toBe(beforeRows[1])
  expect(view.rows()[0]).not.toBe(beforeRows[0])
  expect(view.rows().map((element) => element.textContent)).toEqual(["first (renamed)", "second"])
  view.dispose()
})
