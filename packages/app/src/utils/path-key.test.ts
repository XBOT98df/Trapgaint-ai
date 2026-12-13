import { expect, test } from "bun:test"
import { androidProjectKey, pathKey } from "./path-key"

test("matches existing picker and session paths for the same Android project", () => {
  for (const pkg of ["ai.trapgaint.mobile", "ai.trapgaint.mobile.beta", "ai.trapgaint.mobile.dev"]) {
    const path = `${pkg}/files/work/Notes`
    expect(androidProjectKey(`/data/user/0/${path}/`)).toBe(androidProjectKey(`/data/data/${path}`))
    expect(androidProjectKey(`/data/user/10/${path}`)).not.toBe(androidProjectKey(`/data/data/${path}`))
    expect(pathKey(`/data/user/0/${path}`)).not.toBe(pathKey(`/data/data/${path}`))
  }
  const other = "/data/user/0/org.example/files/Notes"
  expect(androidProjectKey(other)).toBe(pathKey(other))
})
