import { Effect } from "effect"
import { UI } from "../ui"
import { effectCmd } from "../effect-cmd"
import { withNetworkOptions, resolveNetworkOptions } from "../network"
import { Flag } from "@trapgaint-ai/core/flag/flag"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { resolveWebUISource, UI_UPSTREAM, type WebUISource } from "@/server/shared/ui"
import open from "open"
import { networkInterfaces } from "os"

function getNetworkIPs() {
  const nets = networkInterfaces()
  const results: string[] = []

  for (const name of Object.keys(nets)) {
    const net = nets[name]
    if (!net) continue

    for (const netInfo of net) {
      // Skip internal and non-IPv4 addresses
      if (netInfo.internal || netInfo.family !== "IPv4") continue

      // Skip Docker bridge networks (typically 172.x.x.x)
      if (netInfo.address.startsWith("172.")) continue

      results.push(netInfo.address)
    }
  }

  return results
}

/** Which build of the UI the browser is about to load. Worth a line of its own: from a checkout
 *  with nothing built there is no local UI to serve, so the server proxies the hosted app, and
 *  local changes to `packages/app` silently do not appear. */
function describeUISource(source: WebUISource) {
  if (source.kind === "embedded") return "bundled with this build"
  if (source.kind === "directory") return source.dir
  return `${UI_UPSTREAM.host} (remote — run \`bun run --cwd packages/app build\` to serve your own)`
}

export const WebCommand = effectCmd({
  command: "web",
  builder: (yargs) => withNetworkOptions(yargs),
  describe: "start trapgaint server and open web interface",
  // Server loads instances per-request via x-trapgaint-directory header — no
  // ambient project InstanceContext needed at startup.
  instance: false,
  handler: Effect.fn("Cli.web")(function* (args) {
    const { Server } = yield* Effect.promise(() => import("../../server/server"))
    if (!Flag.TRAPGAINT_SERVER_PASSWORD) {
      UI.println(UI.Style.TEXT_WARNING_BOLD + "!  TRAPGAINT_SERVER_PASSWORD is not set; server is unsecured.")
    }
    const fs = yield* FSUtil.Service
    const flags = yield* RuntimeFlags.Service
    const uiSource = yield* resolveWebUISource(fs, {
      disableEmbeddedWebUi: flags.disableEmbeddedWebUi,
      webUiDir: flags.webUiDir,
    })
    const opts = yield* resolveNetworkOptions(args)
    const server = yield* Effect.promise(() => Server.listen(opts))
    UI.empty()
    UI.println(UI.logo("  "))
    UI.empty()

    if (opts.hostname === "0.0.0.0") {
      // Show localhost for local access
      const localhostUrl = `http://localhost:${server.port}`
      UI.println(UI.Style.TEXT_INFO_BOLD + "  Local access:      ", UI.Style.TEXT_NORMAL, localhostUrl)

      // Show network IPs for remote access
      const networkIPs = getNetworkIPs()
      if (networkIPs.length > 0) {
        for (const ip of networkIPs) {
          UI.println(
            UI.Style.TEXT_INFO_BOLD + "  Network access:    ",
            UI.Style.TEXT_NORMAL,
            `http://${ip}:${server.port}`,
          )
        }
      }

      if (opts.mdns) {
        UI.println(
          UI.Style.TEXT_INFO_BOLD + "  mDNS:              ",
          UI.Style.TEXT_NORMAL,
          `${opts.mdnsDomain}:${server.port}`,
        )
      }

      // Open localhost in browser
      open(localhostUrl).catch(() => {})
    } else {
      const displayUrl = server.url.toString()
      UI.println(UI.Style.TEXT_INFO_BOLD + "  Web interface:    ", UI.Style.TEXT_NORMAL, displayUrl)
      open(displayUrl).catch(() => {})
    }

    UI.println(UI.Style.TEXT_INFO_BOLD + "  Web UI:            ", UI.Style.TEXT_NORMAL, describeUISource(uiSource))

    yield* Effect.never
  }),
})
