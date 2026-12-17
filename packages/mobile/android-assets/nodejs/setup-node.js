import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const setup = fileURLToPath(import.meta.url)
const root = path.dirname(setup)
const npm = path.join(root, "node_modules/npm/bin/npm-cli.js")
const npx = path.join(root, "node_modules/npm/bin/npx-cli.js")
const launcher = path.join(path.dirname(process.execPath), "libnpm.so")

// The APK owns executable code. Only links to those programs live in the private bin.
// Refresh links whenever Android relocates nativeLibraryDir after an app update.
export function setupNode(state) {
  const bin = path.join(state, ".runtime-bin")
  const packages = fs.existsSync(npm) && fs.existsSync(npx)
  const targets = new Map([["node", process.execPath], ["nodejs", process.execPath]])
  process.env.TRAPGAINT_NODE = process.execPath
  process.env.TRAPGAINT_NODE_SETUP = setup
  if (packages) {
    Object.assign(process.env, {
      TRAPGAINT_NPM_CLI: npm,
      TRAPGAINT_NPX_CLI: npx,
      npm_config_cache: path.join(state, ".npm"),
      npm_config_prefix: path.join(state, ".npm-global"),
      npm_config_script_shell: process.env.SHELL || "/system/bin/sh",
      npm_config_ignore_scripts: "true",
      npm_config_update_notifier: "false",
    })
    if (fs.existsSync(launcher)) {
      process.env.TRAPGAINT_NPM_SHELL = path.join(root, "npm-shell.js")
      process.env.npm_config_script_shell = launcher
      targets.set("npm", launcher)
      targets.set("npx", launcher)
    }
  }

  fs.mkdirSync(bin, { recursive: true, mode: 0o700 })
  if (!fs.lstatSync(bin).isDirectory()) throw new Error("Expected a private command directory")
  const entries = fs.readdirSync(bin, { withFileTypes: true })
  if (entries.some((entry) => !targets.has(entry.name) || !entry.isSymbolicLink())) {
    throw new Error("Unexpected file in the private command directory")
  }
  const changes = Array.from(targets).filter(([name, target]) =>
    !entries.some((entry) => entry.name === name) || fs.readlinkSync(path.join(bin, name)) !== target,
  )
  if (changes.length) fs.chmodSync(bin, 0o700)
  try {
    for (const [name, target] of changes) {
      const link = path.join(bin, name)
      if (entries.some((entry) => entry.name === name)) fs.unlinkSync(link)
      fs.symlinkSync(target, link)
    }
  } finally {
    fs.chmodSync(bin, 0o500)
  }
  process.env.PATH = [...new Set([...(process.env.PATH || "").split(path.delimiter).filter(Boolean), bin])].join(path.delimiter)
  return bin
}

// Run through the original APK executable so even a missing 'node' link is repairable.
if (process.argv[1] === setup) {
  const bin = setupNode(path.dirname(root))
  for (const command of ["node", "npm", "npx"]) {
    const result = spawnSync(path.join(bin, command), ["--version"], { encoding: "utf8", timeout: 15000 })
    if (result.error || result.status !== 0) {
      console.error(command + " failed verification", result.error?.message || result.stderr)
      process.exitCode = 1
      continue
    }
    console.log(command + " " + result.stdout.trim())
  }
}
