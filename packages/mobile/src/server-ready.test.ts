import { describe, expect, test } from "bun:test"
import { describeStartFailure, parseServerReady } from "./server-ready"

describe("parseServerReady", () => {
  test("accepts what the embedded Node runtime reports and normalises the url", () => {
    expect(parseServerReady({ url: "http://127.0.0.1:4096/", username: "trapgaint", password: "s3cret" })).toEqual({
      url: "http://127.0.0.1:4096",
      username: "trapgaint",
      password: "s3cret",
    })
  })

  test("rejects a non-loopback host so local credentials cannot leave the device", () => {
    expect(
      parseServerReady({ url: "http://evil.test:4096", username: "trapgaint", password: "s3cret" }),
    ).toBeUndefined()
    expect(
      parseServerReady({ url: "http://127.0.0.1.evil.test", username: "trapgaint", password: "s" }),
    ).toBeUndefined()
  })

  test("rejects a server with no password, which any other app on the device could reach", () => {
    expect(parseServerReady({ url: "http://127.0.0.1:4096", username: "trapgaint" })).toBeUndefined()
    expect(parseServerReady({ url: "http://127.0.0.1:4096", username: "trapgaint", password: "" })).toBeUndefined()
  })

  test("rejects malformed, empty, and non-http payloads", () => {
    expect(parseServerReady(undefined)).toBeUndefined()
    expect(parseServerReady("http://127.0.0.1:4096")).toBeUndefined()
    expect(parseServerReady({ url: "not a url", username: "trapgaint", password: "s" })).toBeUndefined()
    expect(parseServerReady({ url: "file:///etc/passwd", username: "trapgaint", password: "s" })).toBeUndefined()
    expect(parseServerReady({ url: "ws://127.0.0.1:4096", username: "trapgaint", password: "s" })).toBeUndefined()
  })

  test("accepts the other loopback spellings the runtime may bind", () => {
    expect(parseServerReady({ url: "http://localhost:4096", username: "u", password: "p" })?.url).toBe(
      "http://localhost:4096",
    )
    expect(parseServerReady({ url: "http://[::1]:4096", username: "u", password: "p" })?.url).toBe("http://[::1]:4096")
  })

  test("preserves the installed app's writable default workspace", () => {
    const ready = { url: "http://127.0.0.1:4096", username: "local", password: "secret" }
    const defaultDirectory = "/data/user/10/ai.trapgaint.mobile/files/Projects"
    expect(parseServerReady({ ...ready, defaultDirectory })?.defaultDirectory).toBe(defaultDirectory)
    expect(parseServerReady({ ...ready, defaultDirectory: "relative" })?.defaultDirectory).toBeUndefined()
  })
})

describe("describeStartFailure", () => {
  test("treats a missing native plugin as permanent, because retrying cannot create one", () => {
    expect(describeStartFailure(Object.assign(new Error("not implemented"), { code: "UNIMPLEMENTED" }))).toEqual({
      message: "not implemented",
      permanent: true,
    })
    expect(describeStartFailure({ code: "UNAVAILABLE", message: "no runtime" })).toEqual({
      message: "no runtime",
      permanent: true,
    })
  })

  test("treats anything the OS or the runtime did as retryable", () => {
    expect(describeStartFailure(new Error("port closed"))).toEqual({ message: "port closed", permanent: false })
    expect(describeStartFailure({ code: "OTHER", message: "killed" })).toEqual({
      message: "killed",
      permanent: false,
    })
  })

  test("never invents prose for an error with nothing readable in it", () => {
    expect(describeStartFailure(undefined)).toEqual({ message: "", permanent: false })
    expect(describeStartFailure({})).toEqual({ message: "", permanent: false })
    expect(describeStartFailure(new Error("   "))).toEqual({ message: "", permanent: false })
    expect(describeStartFailure("bridge closed")).toEqual({ message: "bridge closed", permanent: false })
  })

  test("reads no stack, so the app's own source cannot reach the screen", () => {
    const error = new Error("boom")
    const described = describeStartFailure(error)
    expect(described.message).toBe("boom")
    expect(described.message).not.toContain("embedded-server")
  })

  test("clamps a message long enough to bury the rest of the screen", () => {
    expect(describeStartFailure(new Error("x".repeat(1000))).message).toHaveLength(300)
  })
})
