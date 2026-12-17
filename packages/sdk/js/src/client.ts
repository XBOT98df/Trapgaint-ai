export * from "./gen/types.gen.js"

import { createClient } from "./gen/client/client.gen.js"
import { mergeHeaders } from "./gen/client/utils.gen.js"
import { createSseClient } from "./server-sent-events.js"
import { type Config } from "./gen/client/types.gen.js"
import { TrapgaintClient } from "./gen/sdk.gen.js"
import { checkResponse, defaultBaseUrl, fetchRequest, locationHeaders } from "./client-options.js"
import { wrapClientError } from "./error-interceptor.js"
export { type Config as TrapgaintClientConfig, TrapgaintClient }

function pick(value: string | null, fallback?: string) {
  if (!value) return
  if (!fallback) return value
  if (value === fallback) return fallback
  if (value === encodeURIComponent(fallback)) return fallback
  return value
}

function rewrite(request: Request, directory?: string) {
  if (request.method !== "GET" && request.method !== "HEAD") return request

  const value = pick(request.headers.get("x-trapgaint-directory"), directory)
  if (!value) return request

  const url = new URL(request.url)
  if (!url.searchParams.has("directory")) {
    url.searchParams.set("directory", value)
  }

  const next = new Request(url, request)
  next.headers.delete("x-trapgaint-directory")
  return next
}

export function createTrapgaintClient(config?: Config & { directory?: string }) {
  const options = {
    ...config,
    baseUrl: config?.baseUrl ?? defaultBaseUrl,
    headers: locationHeaders(config),
    fetch: config?.fetch ?? fetchRequest,
  }
  const client = createClient(options)
  client.interceptors.request.use((request) => rewrite(request, options.directory))
  client.interceptors.response.use(checkResponse)
  client.interceptors.error.use(wrapClientError)
  // The frozen v1 generator bypasses fetch and request interceptors for subscriptions.
  client.get.sse = async (request) => {
    const config = client.getConfig()
    const opts = {
      ...config,
      ...request,
      method: "GET" as const,
      headers: mergeHeaders(config.headers, request.headers),
    }
    await opts.requestValidator?.(opts)
    return createSseClient({
      ...opts,
      body: undefined,
      url: client.buildUrl({
        url: opts.url,
        baseUrl: opts.baseUrl,
        query: opts.query,
        querySerializer: opts.querySerializer,
      }),
      onRequest: async (url, init) => rewrite(new Request(url, init), options.directory),
    })
  }
  return new TrapgaintClient({ client })
}
