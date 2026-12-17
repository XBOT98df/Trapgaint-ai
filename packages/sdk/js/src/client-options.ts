import type { Config } from "./v2/gen/client/types.gen.js"
import { mergeHeaders } from "./v2/gen/client/utils.gen.js"

// Keep relative requests on the browser's current origin. Node and Bun need an absolute URL.
export const defaultBaseUrl = typeof location === "undefined" ? "http://localhost:4096" : undefined

export function locationHeaders(
  config: Pick<Config, "headers"> & { directory?: string; experimental_workspaceID?: string } = {},
) {
  const headers = mergeHeaders(Array.isArray(config.headers) ? new Headers(config.headers) : config.headers)
  if (config.directory) headers.set("x-trapgaint-directory", encodeURIComponent(config.directory))
  if (config.experimental_workspaceID) headers.set("x-trapgaint-workspace", config.experimental_workspaceID)
  return headers
}

// Bun's fetch type also exposes preconnect. Keep the wrapper compatible with
// the runtime's own fetch and disable the idle timeout for long-running calls.
export const fetchRequest = Object.assign(
  (input: RequestInfo | URL, init?: RequestInit) => fetch(input, Object.assign({ timeout: false }, init)),
  typeof fetch === "undefined" ? {} : fetch,
) as typeof fetch

export function checkResponse(response: Response) {
  if (!response.ok) return response
  if (response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() === "text/html") {
    void response.body?.cancel().catch(() => {})
    throw new Error("Request is not supported by this version of TrapGaint Server (Server responded with text/html)", {
      cause: { status: response.status },
    })
  }
  return response
}
