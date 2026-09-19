import { describe, expect, test } from "bun:test"
import { startEmbeddedServer, startEmbeddedServerWithRetry, type EmbeddedServerStatus } from "./embedded-server"

const READY = { url: "http://127.0.0.1:4096", username: "trapgaint", password: "s3cret" }

function host(answers: Array<unknown>) {
  const calls: Array<string> = []
  return {
    calls,
    plugin: {
      start: async () => {
        calls.push("start")
        const answer = answers.shift()
        if (answer instanceof Error) throw answer
        return answer
      },
      stop: async () => {
        calls.push("stop")
      },
    },
  }
}

function unimplemented() {
  return Object.assign(new Error('"EmbeddedServer" plugin is not implemented on android'), { code: "UNIMPLEMENTED" })
}

describe("startEmbeddedServer", () => {
  test("returns the server the runtime reported", async () => {
    expect(await startEmbeddedServer(host([READY]).plugin)).toEqual(READY)
  })

  test("treats a payload the handshake rejects as retryable rather than fatal", async () => {
    expect(await startEmbeddedServer(host([{ url: "http://evil.test", username: "u", password: "p" }]).plugin)).toEqual(
      {
        message: "",
        permanent: false,
      },
    )
  })

  test("reports the bridge's own message and code", async () => {
    const result = await startEmbeddedServer(host([unimplemented()]).plugin)
    expect(result).toEqual({ message: '"EmbeddedServer" plugin is not implemented on android', permanent: true })
  })
})

describe("startEmbeddedServerWithRetry", () => {
  test("keeps trying through transient failures and reports each attempt", async () => {
    const target = host([new Error("runtime not up"), { url: "nonsense" }, READY])
    const waits: Array<number> = []
    const status: Array<EmbeddedServerStatus> = []
    const server = await startEmbeddedServerWithRetry({
      host: target.plugin,
      wait: async (ms) => void waits.push(ms),
      onStatus: (next) => void status.push(next),
    })
    expect(server).toEqual(READY)
    expect(target.calls).toEqual(["start", "start", "start"])
    expect(waits).toEqual([500, 1000])
    expect(status).toEqual([
      { type: "retrying", attempt: 1, message: "runtime not up" },
      { type: "retrying", attempt: 2, message: "" },
    ])
  })

  test("stops on a permanent failure instead of hiding it behind an endless splash", async () => {
    const target = host([unimplemented()])
    const waits: Array<number> = []
    const status: Array<EmbeddedServerStatus> = []
    const server = await startEmbeddedServerWithRetry({
      host: target.plugin,
      wait: async (ms) => void waits.push(ms),
      onStatus: (next) => void status.push(next),
    })
    expect(server).toBeUndefined()
    expect(target.calls).toEqual(["start"])
    expect(waits).toEqual([])
    expect(status).toEqual([{ type: "failed", message: '"EmbeddedServer" plugin is not implemented on android' }])
  })

  test("caps the backoff rather than growing it without bound", async () => {
    const target = host(Array.from({ length: 6 }, () => new Error("nope")).concat([READY]))
    const waits: Array<number> = []
    await startEmbeddedServerWithRetry({ host: target.plugin, wait: async (ms) => void waits.push(ms) })
    expect(waits).toEqual([500, 1000, 2000, 4000, 4000, 4000])
  })
})
