import { $ } from "bun"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

async function preview() {
  const site = resolve(import.meta.dir, "../../../trap")
  if (!(await Bun.file(join(site, "out/login.html")).exists())) await $`bun run build`.cwd(site)

  // A new loopback service keeps preview sessions and balances separate for every run.
  process.env.PREVIEW_PORT = "0"
  const { origin } = await import("../../../trap/test/preview.mjs")
  return origin
}
const origin = process.argv.includes("--altare") ? "https://trapgaint-otp.go.altare.global" : await preview()
const home = await mkdtemp(join(tmpdir(), "trapgaint-desktop-"))
const inherit = new Set([
  "PATH",
  "USER",
  "LOGNAME",
  "LANG",
  "SHELL",
  "TERM",
  "TMPDIR",
  "TEMP",
  "TMP",
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "SYSTEMROOT",
  "COMSPEC",
  "PATHEXT",
  "WINDIR",
])
const desktop = Bun.spawn([process.execPath, "--no-env-file", "run", "dev"], {
  cwd: resolve(import.meta.dir, ".."),
  stdin: "inherit",
  stdout: "inherit",
  stderr: "inherit",
  env: {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => inherit.has(key.toUpperCase()))),
    HOME: home,
    USERPROFILE: home,
    XDG_DATA_HOME: join(home, "share"),
    XDG_STATE_HOME: join(home, "state"),
    XDG_CONFIG_HOME: join(home, "config"),
    XDG_CACHE_HOME: join(home, "cache"),
    TRAPGAINT_FRESH_PROFILE: home,
    TRAPGAINT_TEST_HOME: home,
    TRAPGAINT_CHANNEL: "dev",
    TRAPGAINT_PULSE_ORIGIN: origin,
    TRAPGAINT_DISABLE_AUTOUPDATE: "1",
    TRAPGAINT_DISABLE_PROJECT_CONFIG: "1",
    TRAPGAINT_DISABLE_MODELS_FETCH: "1",
    MODELS_DEV_API_JSON: resolve(import.meta.dir, "../../trapgaint/test/tool/fixtures/models-api.json"),
  },
})
const code = await desktop.exited
await rm(home, { recursive: true, force: true })
process.exit(code)
