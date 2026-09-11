import { describe, expect, test } from "bun:test"
import { isAllowedCorsOrigin, isAllowedRequestOrigin } from "./cors"

describe("isAllowedCorsOrigin", () => {
  test("allows the loopback origins a native shell serves the UI from", () => {
    expect(isAllowedCorsOrigin("http://localhost:4096")).toBe(true)
    expect(isAllowedCorsOrigin("http://127.0.0.1:4096")).toBe(true)
    expect(isAllowedCorsOrigin("oc://renderer")).toBe(true)
    expect(isAllowedCorsOrigin("tauri://localhost")).toBe(true)
  })

  test("allows the portless Capacitor WebView origins", () => {
    // The prefix rules all require a port, so these need their own case or the mobile shell
    // cannot reach its own embedded server.
    expect(isAllowedCorsOrigin("http://localhost")).toBe(true)
    expect(isAllowedCorsOrigin("https://localhost")).toBe(true)
    expect(isAllowedCorsOrigin("capacitor://localhost")).toBe(true)
  })

  test("still rejects lookalikes and unlisted origins", () => {
    expect(isAllowedCorsOrigin("https://localhost.evil.test")).toBe(false)
    expect(isAllowedCorsOrigin("http://localhost.evil.test")).toBe(false)
    expect(isAllowedCorsOrigin("http://notlocalhost")).toBe(false)
    expect(isAllowedCorsOrigin("capacitor://evil.test")).toBe(false)
    expect(isAllowedCorsOrigin("https://example.test")).toBe(false)
  })

  test("honours the explicit allowlist", () => {
    expect(isAllowedCorsOrigin("https://example.test", { cors: ["https://example.test"] })).toBe(true)
  })
})

describe("isAllowedRequestOrigin", () => {
  test("accepts a same-host request and the mobile WebView origin", () => {
    expect(isAllowedRequestOrigin("http://127.0.0.1:4096", "127.0.0.1:4096")).toBe(true)
    expect(isAllowedRequestOrigin("https://localhost", "127.0.0.1:4096")).toBe(true)
    expect(isAllowedRequestOrigin("https://evil.test", "127.0.0.1:4096")).toBe(false)
  })
})
