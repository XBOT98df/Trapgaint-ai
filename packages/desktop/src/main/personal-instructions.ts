import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"

export function createPersonalInstructions(configDir: string) {
  // Both agent runtimes read this dedicated file via Global.personalInstructions.
  const file = join(configDir, "desktop", "personalization.json")
  let writing = Promise.resolve()
  const read = () =>
    readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null
      throw error
    })

  const change = async (previous: string | null, next: string | null) => {
    if (previous !== null && typeof previous !== "string") throw new TypeError("Invalid revision")
    if (next !== null && typeof next !== "string") throw new TypeError("Invalid preferences")
    if ((await read()) !== previous) return false
    if (next === previous) return true
    if (next === null) {
      await rm(file)
      return true
    }
    await mkdir(dirname(file), { recursive: true })
    const temporary = join(dirname(file), randomUUID() + ".tmp")
    try {
      await writeFile(temporary, next, { flag: "wx", mode: 0o600 })
      if ((await read()) !== previous) return false
      await rename(temporary, file)
      return true
    } finally {
      await rm(temporary, { force: true })
    }
  }

  return {
    read,
    write(previous: string | null, next: string | null) {
      const result = writing.then(() => change(previous, next))
      writing = result.then(
        () => {},
        () => {},
      )
      return result
    },
  }
}
