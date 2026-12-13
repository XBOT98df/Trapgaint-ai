import { expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createPersonalInstructions } from "./personal-instructions"

test("concurrent profile saves reject a stale edit and clearing preserves other agent instructions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "trapgaint-profile-"))
  try {
    await writeFile(join(dir, "AGENTS.md"), "Existing rules")
    const api = createPersonalInstructions(dir)
    expect(await api.read()).toBeNull()
    const first = '{"nickname":"Sam"}'
    const second = '{"nickname":"Alex"}'
    expect(await Promise.all([api.write(null, first), api.write(null, second)])).toEqual([true, false])
    expect(await createPersonalInstructions(dir).read()).toBe(first)
    expect(await api.write(first, second)).toBe(true)
    expect(await api.write(first, null)).toBe(false)
    expect(await api.write(second, null)).toBe(true)
    expect(await api.read()).toBeNull()
    expect(await readFile(join(dir, "AGENTS.md"), "utf8")).toBe("Existing rules")
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
