export * from "./client.js"
export * from "./server.js"

import { createTrapgaintClient } from "./client.js"
import { createTrapgaintServer } from "./server.js"
import type { ServerOptions } from "./server.js"

export * as data from "./data.js"

export async function createTrapgaint(options?: ServerOptions) {
  const server = await createTrapgaintServer({
    ...options,
  })

  const client = createTrapgaintClient({
    baseUrl: server.url,
  })

  return {
    client,
    server,
  }
}
