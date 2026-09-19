import { test, expect } from "bun:test"
import fs from "fs/promises"
import os from "os"
import path from "path"
import { ConfigVariable } from "../../src/config/variable"

const virtual = { type: "virtual", source: "test", dir: "/tmp" } as const

async function withEnv<T>(entries: Record<string, string>, run: () => Promise<T>) {
  const originals: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(entries)) {
    originals[key] = process.env[key]
    process.env[key] = value
  }
  try {
    return await run()
  } finally {
    for (const [key, original] of Object.entries(originals)) {
      if (original === undefined) delete process.env[key]
      else process.env[key] = original
    }
  }
}

// The substituted text is handed to ConfigParse.jsonc, so a value carrying a
// quote used to close the string it sat in and everything after it became
// config. `{file:}` was already escaped; `{env:}` was not.
test("an env value cannot inject config keys", async () => {
  const text = await withEnv({ CONFIG_VARIABLE_INJECT: 'me", "model": "injected/model' }, () =>
    ConfigVariable.substitute({ ...virtual, text: '{ "username": "{env:CONFIG_VARIABLE_INJECT}" }' }),
  )

  expect(JSON.parse(text)).toEqual({ username: 'me", "model": "injected/model' })
})

// A Windows path is the accidental version of the same bug: `"C:\Users\me"` is
// not a valid JSON string, so the whole config failed to load.
test("an env value with a backslash survives the parse", async () => {
  const text = await withEnv({ CONFIG_VARIABLE_PATH: "C:\\Users\\me" }, () =>
    ConfigVariable.substitute({ ...virtual, text: '{ "username": "{env:CONFIG_VARIABLE_PATH}" }' }),
  )

  expect(JSON.parse(text)).toEqual({ username: "C:\\Users\\me" })
})

test("an env value with a newline survives the parse", async () => {
  const text = await withEnv({ CONFIG_VARIABLE_MULTILINE: "one\ntwo" }, () =>
    ConfigVariable.substitute({ ...virtual, text: '{ "username": "{env:CONFIG_VARIABLE_MULTILINE}" }' }),
  )

  expect(JSON.parse(text)).toEqual({ username: "one\ntwo" })
})

// The well-known remote config substitutes into a bare URL and into header
// values, neither of which is re-parsed — escaping there would corrupt them.
test("raw encoding leaves the value untouched", async () => {
  const text = await withEnv({ CONFIG_VARIABLE_TOKEN: 'a"b\\c' }, () =>
    ConfigVariable.substitute({
      ...virtual,
      text: "Bearer {env:CONFIG_VARIABLE_TOKEN}",
      encode: "raw",
    }),
  )

  expect(text).toBe('Bearer a"b\\c')
})

test("file contents are escaped for json and left alone for raw", async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "config-variable-")))
  try {
    await fs.writeFile(path.join(dir, "token.txt"), 'a"b\\c')
    const source = { type: "virtual", source: "test", dir } as const

    const json = await ConfigVariable.substitute({ ...source, text: '{ "username": "{file:token.txt}" }' })
    expect(JSON.parse(json)).toEqual({ username: 'a"b\\c' })

    const raw = await ConfigVariable.substitute({ ...source, text: "Bearer {file:token.txt}", encode: "raw" })
    expect(raw).toBe('Bearer a"b\\c')
  } finally {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

// An unset variable still has to produce a valid empty string, not a hole.
test("a missing env value substitutes an empty string", async () => {
  delete process.env["CONFIG_VARIABLE_ABSENT"]
  const text = await ConfigVariable.substitute({ ...virtual, text: '{ "username": "{env:CONFIG_VARIABLE_ABSENT}" }' })

  expect(JSON.parse(text)).toEqual({ username: "" })
})
