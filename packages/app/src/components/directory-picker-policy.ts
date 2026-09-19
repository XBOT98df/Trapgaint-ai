import { ServerConnection } from "@/context/server"
import type { NativeOS, Platform } from "@/context/platform"

/** Android runs the same native-shell tier as the desktop, but a WebView has no directory
 *  dialog to open, so it falls back to the in-app browser that lists directories through the
 *  server API — the same one a remote project uses. */
export function directoryPickerKind(platform: Platform["platform"], server: ServerConnection.Any, os?: NativeOS) {
  if (platform === "desktop" && os !== "android" && ServerConnection.local(server)) return "native" as const
  return "server" as const
}
