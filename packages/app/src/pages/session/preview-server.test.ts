import { describe, expect, test } from "bun:test"
import {
  collectPreviewServers,
  extractPreviewUrls,
  normalizePreviewUrl,
  previewSourceFromPart,
  previewUrlAllowed,
} from "./preview-server"

describe("normalizePreviewUrl", () => {
  test("keeps a bare origin bare and drops the empty path", () => {
    expect(normalizePreviewUrl("http://localhost:5173/")).toBe("http://localhost:5173")
    expect(normalizePreviewUrl("http://localhost:5173")).toBe("http://localhost:5173")
  })

  test("assumes http for what someone types into an address bar", () => {
    expect(normalizePreviewUrl("localhost:3000")).toBe("http://localhost:3000")
    expect(normalizePreviewUrl(":3000")).toBe("http://localhost:3000")
  })

  test("rewrites the wildcard hosts a server prints when it binds everything", () => {
    expect(normalizePreviewUrl("http://0.0.0.0:8080")).toBe("http://localhost:8080")
    expect(normalizePreviewUrl("http://[::]:8080")).toBe("http://localhost:8080")
    expect(normalizePreviewUrl("http://[::1]:8080")).toBe("http://[::1]:8080")
  })

  test("keeps a real path and query but throws away the fragment", () => {
    expect(normalizePreviewUrl("http://localhost:3000/docs?q=1#top")).toBe("http://localhost:3000/docs?q=1")
  })

  test("refuses anything that will not load in a frame", () => {
    expect(normalizePreviewUrl("")).toBeUndefined()
    expect(normalizePreviewUrl("file:///tmp/index.html")).toBeUndefined()
    expect(normalizePreviewUrl("not a url")).toBeUndefined()
  })
})

describe("previewUrlAllowed", () => {
  test("passes the loopback addresses a dev server can be on", () => {
    expect(previewUrlAllowed("localhost:3000")).toBe("http://localhost:3000")
    expect(previewUrlAllowed("http://127.0.0.1:8080/app")).toBe("http://127.0.0.1:8080/app")
    expect(previewUrlAllowed("http://[::1]:8080")).toBe("http://[::1]:8080")
    /* A wildcard bind is reachable as localhost, and normalization has already said so. */
    expect(previewUrlAllowed("http://0.0.0.0:8080")).toBe("http://localhost:8080")
  })

  /* The address line parses whatever is typed, so this is the only thing standing between
     a hand-typed remote host and a frame in a panel that exists to show a local server. */
  test("refuses a host that is not this machine", () => {
    expect(previewUrlAllowed("https://example.com")).toBeUndefined()
    expect(previewUrlAllowed("192.168.1.9:3000")).toBeUndefined()
    expect(previewUrlAllowed("http://10.0.0.5:3000")).toBeUndefined()
  })

  /* `localhost.evil.com` resolves wherever its owner points it. */
  test("refuses a host that only starts like loopback", () => {
    expect(previewUrlAllowed("http://localhost.evil.com:3000")).toBeUndefined()
    expect(previewUrlAllowed("http://127.0.0.1.evil.com")).toBeUndefined()
  })

  test("refuses what would not parse at all", () => {
    expect(previewUrlAllowed("")).toBeUndefined()
    expect(previewUrlAllowed("file:///tmp/index.html")).toBeUndefined()
  })
})

describe("extractPreviewUrls", () => {
  test("finds the address a dev server announces", () => {
    const output = ["  VITE v7.0.0  ready in 312 ms", "", "  ➜  Local:   http://localhost:5173/", ""].join("\n")
    expect(extractPreviewUrls(output)).toEqual(["http://localhost:5173"])
  })

  test("trims the punctuation that ends the sentence, not the path", () => {
    expect(extractPreviewUrls("listening on http://127.0.0.1:3000.")).toEqual(["http://127.0.0.1:3000"])
    expect(extractPreviewUrls('open "http://localhost:4321/guide/".')).toEqual(["http://localhost:4321/guide/"])
  })

  test("ignores somebody else's machine", () => {
    expect(extractPreviewUrls("deployed to https://example.com and http://192.168.1.9:3000")).toEqual([])
  })

  /* The host has to end where the loopback name ends. Without that, a longer hostname is
     truncated to its loopback-looking prefix and the picker offers `http://localhost` —
     an address nothing is serving — because a command printed a name that merely starts
     that way. */
  test("ignores a host that only starts like loopback", () => {
    expect(extractPreviewUrls("see http://localhost.evil.com:3000/x")).toEqual([])
    expect(extractPreviewUrls("see http://127.0.0.1.evil.com/x")).toEqual([])
  })

  test("reports each address once, in the order printed", () => {
    const output = "Local: http://localhost:5173/\nNetwork: http://localhost:5173/\nAPI: http://localhost:8787/"
    expect(extractPreviewUrls(output)).toEqual(["http://localhost:5173", "http://localhost:8787"])
  })
})

describe("collectPreviewServers", () => {
  test("puts the newest server first and keeps one entry per origin", () => {
    const servers = collectPreviewServers([
      { text: "Local: http://localhost:5173/", at: 10 },
      { text: "API on http://localhost:8787", at: 20 },
      { text: "restarted: http://localhost:5173/app", at: 30 },
    ])
    expect(servers.map((server) => server.origin)).toEqual(["http://localhost:5173", "http://localhost:8787"])
    /* The newest sighting carries the path, not the first one. */
    expect(servers[0]?.url).toBe("http://localhost:5173/app")
    expect(servers[0]?.at).toBe(30)
  })

  test("an older sighting does not overwrite the newest path", () => {
    const servers = collectPreviewServers([
      { text: "http://localhost:5173/app", at: 30 },
      { text: "http://localhost:5173/", at: 10 },
    ])
    expect(servers).toHaveLength(1)
    expect(servers[0]?.url).toBe("http://localhost:5173/app")
  })

  test("never offers to frame the app itself", () => {
    const servers = collectPreviewServers([{ text: "http://localhost:4096 and http://localhost:5173", at: 1 }], {
      exclude: ["http://localhost:4096/"],
    })
    expect(servers.map((server) => server.origin)).toEqual(["http://localhost:5173"])
  })

  test("caps the list so a chatty log cannot fill the picker", () => {
    const sources = Array.from({ length: 12 }, (_, index) => ({
      text: `http://localhost:${3000 + index}`,
      at: index,
    }))
    expect(collectPreviewServers(sources)).toHaveLength(8)
    expect(collectPreviewServers(sources, { limit: 2 }).map((server) => server.origin)).toEqual([
      "http://localhost:3011",
      "http://localhost:3010",
    ])
  })
})

describe("previewSourceFromPart", () => {
  const shell = (state: Record<string, unknown>) => ({ type: "tool", tool: "bash", state: state as never })

  test("reads the bytes a still-running server has streamed", () => {
    const source = previewSourceFromPart(
      shell({
        status: "running",
        input: { command: "bun dev" },
        metadata: { output: "Local: http://localhost:5173/" },
        time: { start: 42 },
      }),
    )
    expect(source?.at).toBe(42)
    expect(extractPreviewUrls(source?.text ?? "")).toEqual(["http://localhost:5173"])
  })

  test("falls back to the finished output, and reads the command itself", () => {
    const finished = previewSourceFromPart(
      shell({
        status: "completed",
        input: { command: "vite preview" },
        output: "http://localhost:4173/",
        time: { start: 1 },
      }),
    )
    expect(extractPreviewUrls(finished?.text ?? "")).toEqual(["http://localhost:4173"])

    const fromCommand = previewSourceFromPart(
      shell({
        status: "completed",
        input: { command: "curl http://localhost:8787/health" },
        output: "ok",
        time: { start: 1 },
      }),
    )
    expect(extractPreviewUrls(fromCommand?.text ?? "")).toEqual(["http://localhost:8787/health"])
  })

  test("keeps both ends of an endless request log", () => {
    const banner = "ready on http://localhost:3000\n"
    const restart = "\nrestarted on http://localhost:3001"
    const source = previewSourceFromPart(
      shell({
        status: "running",
        input: { command: "npm start" },
        metadata: { output: banner + "GET / 200\n".repeat(4000) + restart },
        time: { start: 1 },
      }),
    )
    expect(extractPreviewUrls(source?.text ?? "")).toEqual(["http://localhost:3000", "http://localhost:3001"])
  })

  test("skips parts that cannot have started a server", () => {
    expect(previewSourceFromPart({ type: "text" })).toBeUndefined()
    expect(previewSourceFromPart({ type: "tool", tool: "edit", state: { status: "completed" } })).toBeUndefined()
    expect(previewSourceFromPart(shell({ status: "pending" }))).toBeUndefined()
  })

  const launch = (state: Record<string, unknown>) => ({ type: "tool", tool: "preview_start", state: state as never })

  test("reads the origin the launch tool reports in metadata", () => {
    const source = previewSourceFromPart(
      launch({
        status: "completed",
        input: { name: "dev" },
        metadata: { serverId: "p1", origin: "http://localhost:5173" },
        time: { start: 99 },
      }),
    )
    expect(source?.at).toBe(99)
    /* The origin flows through the same loopback parsing as a printed address. */
    expect(extractPreviewUrls(source?.text ?? "")).toEqual(["http://localhost:5173"])
  })

  test("folds a launched origin into the panel's server list", () => {
    const source = previewSourceFromPart(
      launch({ status: "running", metadata: { origin: "http://localhost:4321/app" }, time: { start: 5 } }),
    )
    expect(collectPreviewServers(source ? [source] : []).map((server) => server.origin)).toEqual([
      "http://localhost:4321",
    ])
  })

  test("ignores a launch part with no origin yet", () => {
    expect(previewSourceFromPart(launch({ status: "running", metadata: {}, time: { start: 5 } }))).toBeUndefined()
    expect(previewSourceFromPart(launch({ status: "pending" }))).toBeUndefined()
  })

  test("refuses a launched origin that is not this machine", () => {
    const source = previewSourceFromPart(
      launch({ status: "completed", metadata: { origin: "https://example.com" }, time: { start: 1 } }),
    )
    /* Detection hands the string on, but the loopback guard drops it before it frames. */
    expect(collectPreviewServers(source ? [source] : [])).toEqual([])
  })
})
