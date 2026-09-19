import { Context } from "effect"

const trapgaintOrigin = /^https:\/\/([a-z0-9-]+\.)*trapgaint\.ai$/

export type CorsOptions = { readonly cors?: ReadonlyArray<string> }

export const CorsConfig = Context.Reference<CorsOptions | undefined>("@trapgaint/ServerCorsConfig", {
  defaultValue: () => undefined,
})

export function isAllowedCorsOrigin(input: string | undefined, opts?: CorsOptions) {
  if (!input) return true
  if (input.startsWith("http://localhost:")) return true
  if (input.startsWith("http://127.0.0.1:")) return true
  if (input.startsWith("oc://renderer")) return true
  if (input === "tauri://localhost" || input === "http://tauri.localhost" || input === "https://tauri.localhost")
    return true
  // Android and iOS WebViews serve the bundled UI from a fixed loopback origin with no port,
  // so the "http://localhost:" prefixes above never match them. Capacitor's androidScheme
  // decides which one: "http" (what packages/mobile uses, so the plain-HTTP loopback server is
  // not mixed content) or the "https" default; capacitor://localhost is the iOS scheme.
  if (input === "http://localhost" || input === "https://localhost" || input === "capacitor://localhost") return true
  if (trapgaintOrigin.test(input)) return true
  return opts?.cors?.includes(input) ?? false
}

export function isAllowedRequestOrigin(input: string | undefined, host: string | undefined, opts?: CorsOptions) {
  if (!input) return true
  if (host && sameHost(input, host)) return true
  return isAllowedCorsOrigin(input, opts)
}

function sameHost(origin: string, host: string) {
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}
