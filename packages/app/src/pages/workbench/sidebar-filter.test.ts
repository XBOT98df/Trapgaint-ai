import { describe, expect, test } from "bun:test"
import type { Session } from "@trapgaint-ai/sdk/v2/client"
import { filterSidebarHistory, sidebarDefaults, type SidebarFilters } from "./sidebar-filter"

const day = 24 * 60 * 60 * 1000
const now = new Date(2025, 6, 15, 0, 15).getTime()
const item = (id: string, title: string, directory: string, updated: number): Session => ({
  id,
  title,
  directory,
  slug: id,
  projectID: "one",
  version: "",
  time: { created: 0, updated },
})
const one = item("one", "Review change", "/project", now - 30 * 60 * 1000)
const two = item("two", "Write notes", "/sandbox", now)
const three = item("three", "Fix edge case", "/elsewhere", now - 10 * day)

function groups(filters: Partial<SidebarFilters> = {}, search = "") {
  return filterSidebarHistory({
    repositories: new Map([
      ["/elsewhere", { name: "Other", directory: "/elsewhere", sessions: [three] }],
      ["/project", { name: "Project", directory: "/project", sessions: [one, two] }],
      ["/empty", { name: "Empty", directory: "/empty", sessions: [] }],
    ]),
    filters: { ...sidebarDefaults, ...filters },
    search,
    now,
    local: true,
    environment: "Local",
    status: (session) => (session.id === one.id ? "working" : "done"),
    unread: (session) => session.id === three.id,
    label: (id) => id,
  })
}

describe("Agents sidebar history filters", () => {
  test("retains empty opened repositories and groups worktree history under its repository", () => {
    expect([...groups().keys()]).toEqual(["/elsewhere", "/project", "/empty"])
    expect(groups().get("/project")?.sessions).toEqual([two, one])
    expect(groups({ grouping: "workspace" }).get("/sandbox")?.sessions).toEqual([two])
  })
  test("matches the chat title, project name or worktree path", () => {
    expect(groups({}, " CHanGE ").get("/project")?.sessions).toEqual([one])
    expect(groups({}, "PROJECT").get("/project")?.sessions).toEqual([two, one])
    expect(groups({}, "SaNdBoX").get("/project")?.sessions).toEqual([two])
    expect(groups({}, "missing").size).toBe(0)
  })
  test("places today and yesterday on opposite sides of local midnight", () => {
    expect([...groups({ grouping: "updated" }).keys()]).toEqual(["today", "yesterday", "older"])
  })
  test("combines selected statuses as alternatives and orders groups by their latest update", () => {
    const filtered = groups({ status: ["working", "unread"], groupOrder: "updated" })
    expect([...filtered.keys()]).toEqual(["/project", "/elsewhere"])
    expect(filtered.get("/project")?.sessions).toEqual([one])
    expect(groups({ grouping: "status" }).get("working")?.sessions).toEqual([one])
    expect(groups({ chatOrder: "status" }).get("/project")?.sessions).toEqual([one, two])
  })
  test("filters and groups by the current server's environment", () => {
    expect(groups({ environment: "remote" }).size).toBe(0)
    expect(groups({ environment: "local", grouping: "environment" }).get("environment")?.sessions).toEqual([
      two,
      one,
      three,
    ])
  })
})
