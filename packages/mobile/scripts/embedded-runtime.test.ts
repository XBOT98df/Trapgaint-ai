import { describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// Exercise the real Android entrypoint with a local listener fixture. The host's normal PATH
// would hide a missing node alias, so only the child command gets the restricted Android PATH.
async function runtime() {
  const home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mobile runtime-")))
  const bundle = path.join(home, "nodejs")
  const bin = path.join(home, ".runtime-bin")
  const project = path.join(home, "Projects")
  const source = path.resolve(import.meta.dirname, "../android-assets/nodejs")
  await fs.mkdir(bundle)
  await fs.copyFile(path.join(source, "main.js"), path.join(bundle, "main.js"))
  await fs.copyFile(path.join(source, "setup-node.js"), path.join(bundle, "setup-node.js"))
  await fs.copyFile(path.join(source, "package.json"), path.join(bundle, "package.json"))
  await Bun.write(
    path.join(bundle, "node.js"),
    `import { spawnSync } from "node:child_process"
    import fs from "node:fs"
    export const Server = {
      async listen() {
        const result = spawnSync(process.env.SHELL, ["-c", "node -p '1 + 2' >> notes.txt"], { encoding: "utf8" })
        fs.writeFileSync("run.json", JSON.stringify({
          client: process.env.TRAPGAINT_CLIENT, cwd: process.cwd(), pwd: process.env.PWD, path: process.env.PATH,
          node: process.execPath, exit: result.status, error: result.stderr,
        }))
        return { url: "http://127.0.0.1:4096/" }
      },
    }`,
  )
  return {
    bin,
    project,
    async run(expectedError?: string) {
      const child = Bun.spawn([Bun.which("node")!, "main.js"], {
        cwd: bundle,
        env: { HOME: home, TRAPGAINT_STATE_HOME: home, PATH: "/system/bin", PWD: bundle, SHELL: "/bin/sh" },
        stdout: "pipe",
        stderr: "pipe",
      })
      const output = await new Response(child.stdout).text()
      expect(await child.exited, await new Response(child.stderr).text()).toBe(expectedError ? 1 : 0)
      expect(output).not.toContain('"password"')
      if (expectedError) {
        expect(output).toContain('"type":"error"')
        expect(output).toContain(expectedError)
        return
      }
      expect(output).toContain('"type":"ready"')
      return Bun.file(path.join(project, "run.json")).json()
    },
    async [Symbol.asyncDispose]() {
      if ((await fs.lstat(bin).catch(() => undefined))?.isDirectory()) await fs.chmod(bin, 0o700)
      await fs.rm(home, { recursive: true, force: true })
    },
  }
}

describe.skipIf(process.platform === "win32")("Android Node startup", () => {
  test("a shell command can run the embedded Node in the persistent project across starts", async () => {
    await using fixture = await runtime()
    const result = await fixture.run()
    expect(result.client).toBe("mobile")
    expect(result.cwd).toBe(fixture.project)
    expect(result.pwd).toBe(fixture.project)
    expect(result.path).toBe("/system/bin:" + fixture.bin)
    expect(result.exit, result.error).toBe(0)
    expect(await fs.readlink(path.join(fixture.bin, "node"))).toBe(result.node)
    expect((await fs.stat(fixture.bin)).mode & 0o222).toBe(0)
    expect((await fixture.run()).exit).toBe(0)
    expect(await Bun.file(path.join(fixture.project, "notes.txt")).text()).toBe("3\n3\n")
  })

  test("refuses to start the agent in app settings through a substituted Projects link", async () => {
    await using fixture = await runtime()
    const settings = path.join(path.dirname(fixture.project), ".config")
    await fs.mkdir(settings)
    await fs.symlink(settings, fixture.project)
    await fixture.run("The private Projects folder must be a local directory.")
    expect(await fs.readdir(settings)).toEqual([])
  })

  test("replaces a stale alias after the native library directory changes", async () => {
    await using fixture = await runtime()
    await fs.mkdir(fixture.bin)
    await fs.symlink("/old-install/libnode.so", path.join(fixture.bin, "node"))
    await fs.chmod(fixture.bin, 0o500)
    const result = await fixture.run()
    expect(result.exit, result.error).toBe(0)
    expect(await fs.readlink(path.join(fixture.bin, "node"))).toBe(result.node)
  })

  test("does not add a directory containing an unexpected executable to PATH", async () => {
    await using fixture = await runtime()
    await fs.mkdir(fixture.bin)
    await Bun.write(path.join(fixture.bin, "node"), "unexpected file")
    expect((await fixture.run()).path).toBe("/system/bin")
    expect(await Bun.file(path.join(fixture.bin, "node")).text()).toBe("unexpected file")
  })
})
