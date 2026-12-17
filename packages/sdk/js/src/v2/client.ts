export * from "./gen/types.gen.js"
export type { FileSystemEntry as LocationFileSystemEntry } from "./gen/types.gen.js"

import { createClient } from "./gen/client/client.gen.js"
import { type Config } from "./gen/client/types.gen.js"
import { TrapgaintClient } from "./gen/sdk.gen.js"
import { checkResponse, defaultBaseUrl, fetchRequest, locationHeaders } from "../client-options.js"
import { wrapClientError } from "../error-interceptor.js"
import { threadLocations } from "./thread.js"
export { type Config as TrapgaintClientConfig, TrapgaintClient }

function pick(value: string | null, fallback?: string, encode?: (value: string) => string) {
  if (!value) return
  if (!fallback) return value
  if (value === fallback) return fallback
  if (encode && value === encode(fallback)) return fallback
  return value
}

function rewrite(request: Request, values: { directory?: string; workspace?: string }) {
  if (request.method !== "GET" && request.method !== "HEAD") return request

  const url = new URL(request.url)
  let changed = false

  for (const [name, key] of [
    ["x-trapgaint-directory", "directory"],
    ["x-trapgaint-workspace", "workspace"],
  ] as const) {
    const value = pick(
      request.headers.get(name),
      key === "directory" ? values.directory : values.workspace,
      key === "directory" ? encodeURIComponent : undefined,
    )
    if (!value) continue
    const nested = `location[${key}]`
    const scoped = url.pathname.startsWith("/api/")
    const explicit = (scoped ? url.searchParams.get(nested) : null) ?? url.searchParams.get(key)
    url.searchParams.set(key, explicit ?? value)
    if (scoped) url.searchParams.set(nested, explicit ?? value)
    changed = true
  }

  if (!changed) return request

  const next = new Request(url, request)
  next.headers.delete("x-trapgaint-directory")
  next.headers.delete("x-trapgaint-workspace")
  return next
}

export function createTrapgaintClient(config?: Config & { directory?: string; experimental_workspaceID?: string }) {
  const options = {
    ...config,
    baseUrl: config?.baseUrl ?? defaultBaseUrl,
    headers: locationHeaders(config),
    fetch: config?.fetch ?? fetchRequest,
  }
  const client = createClient(options)
  client.interceptors.request.use((request) =>
    rewrite(request, {
      directory: options.directory,
      workspace: options.experimental_workspaceID,
    }),
  )
  client.interceptors.response.use(checkResponse)
  client.interceptors.error.use(wrapClientError)
  const sdk = new TrapgaintClient({ client })
  if (options.directory)
    threadLocations.set(sdk, { directory: options.directory, workspaceID: options.experimental_workspaceID })
  return sdk
}

export { startThread, resumeThread, Thread, type ThreadOptions, type Turn, type TurnOptions } from "./thread.js"
