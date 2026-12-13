// The backend, running inside the app.
//
// This is the entry point the embedded Node runtime executes, and the mobile counterpart of
// packages/desktop/src/main/sidecar.ts: the same bundle (./node.js, produced by
// packages/trapgaint/script/build-node.ts), the same loopback server, the same credentials
// handshake into the UI.
//
// The runtime owns the port and the password, which is the inverse of desktop where the main
// process picks them: a WebView cannot probe for a free port. Server.listen({ port: 0 }) prefers
// 4096 and falls back to any free port, and the port it actually got is reported back below.

import { randomUUID } from "node:crypto"
import fs from "node:fs"
import path from "node:path"

const username = "trapgaint"
const password = randomUUID()

main().catch((error) => {
  report({ type: "error", error: { message: describe(error), stack: error?.stack } })
  process.exitCode = 1
})

/** The one string the native host is allowed to show, so it has to carry the actual reason.
 *
 *  A failed bind arrives as a ServeError whose own message is empty — the cause (EADDRINUSE from a
 *  runtime that outlived the app, EPERM on a locked-down device) hangs off error.cause, and without
 *  walking it the UI would say no more than "the backend did not start". */
function describe(error) {
  const parts = []
  const seen = new Set()
  for (let current = error; current !== undefined && current !== null; current = current.cause) {
    if (typeof current !== "object") {
      parts.push(String(current))
      break
    }
    if (seen.has(current)) break
    seen.add(current)
    const label = String(current.message ?? "").trim() || current._tag || current.name
    if (label && !parts.includes(label)) parts.push(label)
  }
  return parts.join(": ")
}

async function main() {
  const state = process.env.TRAPGAINT_STATE_HOME ?? process.env.XDG_STATE_HOME
  if (!state) throw new Error("TRAPGAINT_STATE_HOME must be set to the app's private files directory")
  // stageBundle replaces the extracted JavaScript directory after each APK update.
  // Keep project files in a sibling directory that outlives the installed bundle.
  const defaultDirectory = path.join(state, "Projects")
  fs.mkdirSync(defaultDirectory, { recursive: true })
  process.chdir(defaultDirectory)
  exposeNode(state)

  Object.assign(process.env, {
    // Authentication is read from the environment rather than from listen options — see
    // packages/server/src/auth.ts. On Android every app on the device can reach 127.0.0.1, so a
    // password is not optional here.
    TRAPGAINT_SERVER_USERNAME: username,
    TRAPGAINT_SERVER_PASSWORD: password,
    XDG_STATE_HOME: state,
    TRAPGAINT_CLIENT: "mobile",
    PWD: process.cwd(),
  })
  ensureLoopbackNoProxy()

  const { Server } = await import("./node.js")
  const listener = await Server.listen({
    port: 0,
    hostname: "127.0.0.1",
    // The WebView serves the UI from http://localhost with no port, a different origin from the
    // server's. packages/server/src/cors.ts allows it as well; naming it here keeps this entry
    // readable on its own.
    cors: ["http://localhost"],
  })

  process.on("SIGTERM", () => {
    void listener.stop(true).finally(() => process.exit(0))
  })

  report({
    type: "ready",
    url: listener.url.toString(),
    username,
    password,
    pid: process.pid,
    defaultDirectory: process.cwd(),
  })
}

/** Android installs the Node executable as libnode.so. Give child processes the familiar
 *  command name without copying an executable into app storage or putting Projects on PATH.
 *  The install path may change after an APK update. */
function exposeNode(state) {
  const bin = path.join(state, ".runtime-bin")
  const node = path.join(bin, "node")
  try {
    fs.mkdirSync(bin, { recursive: true, mode: 0o700 })
    if (!fs.lstatSync(bin).isDirectory() || fs.readdirSync(bin).some((name) => name !== "node")) return
    const existing = fs.lstatSync(node, { throwIfNoEntry: false })
    if (existing && !existing.isSymbolicLink()) return
    if (!existing || fs.readlinkSync(node) !== process.execPath) {
      fs.chmodSync(bin, 0o700)
      if (existing) fs.unlinkSync(node)
      fs.symlinkSync(process.execPath, node)
    }
    fs.chmodSync(bin, 0o500)
    process.env.PATH = [process.env.PATH, bin].filter(Boolean).join(path.delimiter)
  } catch (error) {
    // A filesystem that refuses links should still allow the local server to start.
    console.warn("Could not expose the embedded node command", error.code)
  }
}

/** A proxy configured for the device must not swallow requests to the app's own server. */
function ensureLoopbackNoProxy() {
  const loopback = ["127.0.0.1", "localhost", "::1"]
  for (const key of ["NO_PROXY", "no_proxy"]) {
    const items = (process.env[key] ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
    for (const host of loopback) {
      if (items.some((value) => value.toLowerCase() === host)) continue
      items.push(host)
    }
    process.env[key] = items.join(",")
  }
}

/** The native host reads this payload from the file named by TRAPGAINT_READY_FILE, written to a
 *  temporary path and renamed so the host can never read a half-written file.
 *
 *  The pid is in it so the host can stop a runtime that outlived the app: Android killing an app
 *  does not kill the processes it started, and a second backend on the same database is worse than
 *  a slow start.
 *
 *  The same message goes to stdout — which lands in logcat — with the password removed, so a
 *  failed startup stays diagnosable without putting the server's credentials in the device log. */
function report(message) {
  const { password: _password, ...loggable } = message
  console.log(`TRAPGAINT_READY ${JSON.stringify(loggable)}`)

  const target = process.env.TRAPGAINT_READY_FILE
  if (!target) return
  try {
    const temporary = `${target}.${process.pid}.tmp`
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(temporary, JSON.stringify(message), { mode: 0o600 })
    fs.renameSync(temporary, target)
  } catch (error) {
    console.error("failed to write the ready file", error)
  }
}
