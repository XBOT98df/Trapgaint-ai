import { describe, expect, test } from "bun:test"
import { detect, redact, REDACTED } from "@trapgaint-ai/core/util/secret"

describe("redact", () => {
  test("collapses bearer tokens into a single marker", () => {
    const cases: [string, string][] = [
      ["Bearer abcde+fghijklmnopqrstuvwxyz012345", `Bearer ${REDACTED}`],
      ["Bearer AbcdefghijklMN09._~+/-==; echo done", `Bearer ${REDACTED}; echo done`],
      ["authorization: bEaReR\tabcdefghijklmnop", `authorization: Bearer ${REDACTED}`],
      ["Bearer   abcdefghijklmnop", `Bearer ${REDACTED}`],
    ]
    for (const [input, expected] of cases) expect(redact(input)).toBe(expected)
  })

  test("leaves bearer look-alikes alone", () => {
    const cases = [
      "Bearer of good news",
      "Bearer abcdefghijklmno",
      "NotABearer abcdefghijklmnop",
      "Bearerabcdefghijklmnop",
      "Bearer\nabcdefghijklmnop",
    ]
    for (const input of cases) expect(redact(input)).toBe(input)
  })

  test("redacts well-known key shapes whole", () => {
    const cases: [string, string][] = [
      ["export KEY=sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWx", `export KEY=${REDACTED}`],
      ["ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", REDACTED],
      ["github_pat_ABCDEFGHIJKLMNOPQRSTUV_abcdefghij", REDACTED],
      ["id AKIAABCDEFGHIJKLMNOP here", `id ${REDACTED} here`],
      ["AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ0123456", REDACTED],
      ["xoxb-1234567890-abcdefghij", REDACTED],
      ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1g", REDACTED],
    ]
    for (const [input, expected] of cases) expect(redact(input)).toBe(expected)
  })

  test("keeps the assignment key and separator readable", () => {
    expect(redact("TRAPGAINT_API_KEY=abcdefghijkl")).toBe(`TRAPGAINT_API_KEY=${REDACTED}`)
    expect(redact('{"token": "abcdefghijkl"}')).toBe(`{"token": "${REDACTED}"}`)
    expect(redact("--password  hunter2hunter2")).toBe(`--password  ${REDACTED}`)
    expect(redact("aws.secret = abcdefghijkl")).toBe(`aws.secret = ${REDACTED}`)
    expect(redact("-H 'x-api-key: abcdefghijkl'")).toBe(`-H 'x-api-key: ${REDACTED}'`)
    expect(redact("--password=abcdefghijkl")).toBe(`--password=${REDACTED}`)
  })

  test("does not treat a following flag as a credential value", () => {
    expect(redact("mysql --password --verbose")).toBe("mysql --password --verbose")
  })

  test("does not fire on short or absent values", () => {
    const cases = ["token=", "password: abc", "the secret of success", "api_key"]
    for (const input of cases) expect(redact(input)).toBe(input)
  })

  test("strips whole PEM blocks including the armor", () => {
    const pem = ["-----BEGIN RSA PRIVATE KEY-----", "AAAABBBBCCCC", "DDDDEEEE", "-----END RSA PRIVATE KEY-----"].join(
      "\n",
    )
    expect(redact(`before\n${pem}\nafter`)).toBe(`before\n${REDACTED}\nafter`)
  })

  test("handles empty input and reports detection", () => {
    expect(redact("")).toBe("")
    expect(detect("git status")).toBe(false)
    expect(detect("curl -H 'Authorization: Bearer abcdefghijklmnop'")).toBe(true)
  })

  test("redacts every occurrence, including adjacent ones", () => {
    expect(redact("token=abcdefghijkl,secret=mnopqrstuvwx")).toBe(`token=${REDACTED},secret=${REDACTED}`)
    expect(redact("A_TOKEN=abcdefghijkl\nB_SECRET=mnopqrstuvwx")).toBe(`A_TOKEN=${REDACTED}\nB_SECRET=${REDACTED}`)
  })

  test("is idempotent", () => {
    const once = redact("export TRAPGAINT_API_KEY=sk-abcdefghijklmnopqrstuv")
    expect(redact(once)).toBe(once)
  })

  test("uses no regex features missing from the browsers the web bundle targets", () => {
    // Lookbehind lands in Safari 16.4. This module renders tool calls in the
    // share pages, so a lookbehind here would be a parse error, not a bad match.
    const source = Bun.file(new URL("../../src/util/secret.ts", import.meta.url)).text()
    return source.then((text) => expect(text).not.toContain("(?<"))
  })
})
