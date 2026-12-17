import { expect, test } from "bun:test"
import { getEventListeners } from "node:events"
import { chmod, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const v1 = await import("../src/server")
const v2 = await import("../src/v2/server")

async function cli(source: string) {
  const dir = await mkdtemp(join(tmpdir(), "sdk server "))
  const script = join(dir, "cli.js")
  const executable = process.platform === "win32" ? join(dir, "cli.cmd") : script
  await Bun.write(script, "#!/usr/bin/env bun\n" + source)
  if (process.platform === "win32") {
    await Bun.write(executable, '@echo off\r\n"' + process.execPath + '" "' + script + '" %*\r\n')
  }
  await chmod(executable, 0o755)
  return {
    executable,
    async [Symbol.asyncDispose]() {
      await rm(dir, { recursive: true, force: true })
    },
  }
}

for (const [version, sdk] of [
  ["v1", v1],
  ["v2", v2],
] as const) {
  test(version + " waits for a complete stdout announcement despite split writes and interleaved stderr", async () => {
    await using child = await cli(
      [
        'if (process.argv.slice(2).join(" ") !== "serve --hostname=localhost --port=0 --log-level=WARN") process.exit(1)',
        'if (JSON.parse(process.env.TRAPGAINT_CONFIG_CONTENT).logLevel !== "WARN") process.exit(2)',
        'process.stderr.write("trapgaint server listening on http://localhost:7777\\n")',
        'process.stdout.write("Logging started\\ntrapgaint server listening")',
        "await Bun.sleep(15)",
        'process.stderr.write("an unrelated diagnostic\\n")',
        'process.stdout.write(" on http://127.0.0.1:4")',
        "await Bun.sleep(15)",
        'process.stdout.write("096\\r\\n")',
        "setTimeout(() => process.exit(3), 5000)",
      ].join("\n"),
    )
    const controller = new AbortController()
    const server = await sdk.createTrapgaintServer({
      executable: child.executable,
      hostname: "localhost",
      port: 0,
      config: { logLevel: "WARN" },
      signal: controller.signal,
    })
    expect(server.url).toBe("http://127.0.0.1:4096")
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(1)
    server.close()
    server.close()
    expect((await server.exited).code).not.toBe(3)
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
  })

  test(version + " passes arguments to the configured terminal executable and reports exit", async () => {
    await using child = await cli(
      'process.exit(process.argv.slice(2).join(",") === "--project=a b,--model=m,--session=s,--agent=build" ? 0 : 1)',
    )
    const tui = sdk.createTrapgaintTui({
      executable: child.executable,
      project: "a b",
      model: "m",
      session: "s",
      agent: "build",
    })
    expect((await tui.exited).code).toBe(0)
    tui.close()
  })

  test(version + " rejects already aborted launches before resolving the executable", async () => {
    const options = { signal: AbortSignal.abort(new Error("cancel before launch")), executable: "missing-sdk-cli" }
    await expect(sdk.createTrapgaintServer(options)).rejects.toThrow("cancel before launch")
    expect(() => sdk.createTrapgaintTui(options)).toThrow("cancel before launch")
  })
}

test("reports a spawn failure from either launcher without an unhandled child error", async () => {
  const options = { executable: join(tmpdir(), "missing-sdk-cli-" + crypto.randomUUID()) }
  await expect(v1.createTrapgaintServer(options)).rejects.toMatchObject({ code: "ENOENT" })
  await expect(v2.createTrapgaintTui(options).exited).rejects.toMatchObject({ code: "ENOENT" })
})

test("drains both streams after readiness and handles a bare IPv6 address", async () => {
  await using child = await cli(
    [
      'console.log("trapgaint server listening on http://::1:4096")',
      "await Bun.sleep(20)",
      "for (const pipe of [process.stdout, process.stderr]) {",
      '  await new Promise(resolve => pipe.write("x".repeat(2 ** 20), resolve))',
      "}",
    ].join("\n"),
  )
  const server = await v2.createTrapgaintServer({ executable: child.executable })
  expect(server.url).toBe("http://[::1]:4096")
  expect((await server.exited).code).toBe(0)
})

test("limits startup logs and preserves the last diagnostic on early exit", async () => {
  await using child = await cli('console.error("first" + "x".repeat(65536) + "last diagnostic"); process.exitCode = 7')
  const error = await v2.createTrapgaintServer({ executable: child.executable }).catch((error: unknown) => error)
  expect(error).toBeInstanceOf(Error)
  if (!(error instanceof Error)) throw error
  expect(error.message).toContain("Server exited with code 7")
  expect(error.message).toContain("last diagnostic")
  expect(error.message).not.toContain("first")
  expect(error.message.length).toBeLessThan(8500)
})

test("rejects malformed announcements and removes abort listeners", async () => {
  await using child = await cli('console.log("trapgaint server listening on http://localhost:70000")')
  const signal = new AbortController().signal
  await expect(v1.createTrapgaintServer({ executable: child.executable, signal })).rejects.toThrow("Failed to parse")
  expect(getEventListeners(signal, "abort")).toHaveLength(0)
})

test("aborting after ready stops the running server", async () => {
  await using child = await cli(
    'console.log("trapgaint server listening on http://localhost:8080"); await Bun.sleep(5000)',
  )
  const controller = new AbortController()
  const server = await v1.createTrapgaintServer({ executable: child.executable, signal: controller.signal })
  controller.abort()
  expect((await server.exited).code).not.toBe(0)
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
})

for (const mode of ["timeout", "abort"]) {
  test.skipIf(process.platform === "win32")(mode + " stops an unready child and removes abort listeners", async () => {
    await using child = await cli(
      [
        'process.on("SIGTERM", () => { require("node:fs").writeFileSync(import.meta.path + ".closed", "closed"); process.exit() })',
        'await Bun.write(import.meta.path + ".started", "ready")',
        "await Bun.sleep(5000)",
      ].join("\n"),
    )
    const controller = new AbortController()
    const task = v2.createTrapgaintServer({
      executable: child.executable,
      signal: controller.signal,
      timeout: mode === "timeout" ? 1500 : 5000,
    })
    if (mode === "abort") {
      await waitForFile(child.executable + ".started")
      controller.abort(new Error("stop startup"))
    }
    await expect(task).rejects.toThrow(mode === "timeout" ? "Timeout waiting" : "stop startup")
    await waitForFile(child.executable + ".closed")
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0)
  })
}

async function waitForFile(file: string) {
  const deadline = Date.now() + 2500
  while (!(await Bun.file(file).exists())) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + file)
    await Bun.sleep(10)
  }
}
