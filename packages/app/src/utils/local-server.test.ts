import { describe, expect, test } from "bun:test"
import { localSidecarConnection } from "./local-server"
import { ServerConnection } from "@/context/server"

describe("localSidecarConnection", () => {
  test("produces the built-in local connection every native shell uses", () => {
    const conn = localSidecarConnection(
      { url: "http://127.0.0.1:53211", username: "trapgaint", password: "secret" },
      "Local",
    )

    expect(conn).toEqual({
      displayName: "Local",
      type: "sidecar",
      variant: "base",
      http: { url: "http://127.0.0.1:53211", username: "trapgaint", password: "secret" },
    })
    // The key is what project state, the active-server setting and persistence are scoped by,
    // so a mobile shell must land on the same one the desktop sidecar does.
    expect(ServerConnection.key(conn)).toBe(ServerConnection.Key.make("sidecar"))
    expect(ServerConnection.builtin(conn)).toBe(true)
    expect(ServerConnection.local(conn)).toBe(true)
  })

  test("drops absent credentials instead of forwarding null", () => {
    const conn = localSidecarConnection({ url: "http://127.0.0.1:4096", username: null, password: null }, "Local")
    expect(conn.http.username).toBeUndefined()
    expect(conn.http.password).toBeUndefined()
  })
})
