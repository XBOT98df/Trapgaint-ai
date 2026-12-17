import { get } from "node:https"
import { getCACertificates } from "node:tls"
import { issuerChain } from "./issuer-chain"

// Android runs Node without a system curl executable. Supply only verified
// intermediates on this one anonymous GET. Leave global/provider trust alone.
export function issuerGet(url: URL, headers: Readonly<Record<string, string>>, limit: number, signal: AbortSignal) {
  const roots = getCACertificates("default")
  const chain = issuerChain(roots)
  if (!chain.length) throw new Error("No matching trusted issuer")
  return new Promise<Response>((resolve, reject) => {
    const request = get(url, {
      agent: false,
      headers: { ...headers, "accept-encoding": "identity" },
      ca: [...roots, ...chain],
      rejectUnauthorized: true,
      signal,
      timeout: 15_000,
    })
    request.once("timeout", () => request.destroy(new Error("Request timed out")))
    request.once("error", reject)
    request.once("response", (response) => {
      const read = async () => {
        const status = response.statusCode
        if (!status || Number(response.headers["content-length"]) > limit ||
          (response.headers["content-encoding"] && response.headers["content-encoding"] !== "identity")) {
          response.destroy()
          throw new Error("Unexpected download response")
        }
        const chunks: Buffer[] = []
        let size = 0
        for await (const chunk of response) {
          size += chunk.length
          if (size > limit) throw new Error("Response too large")
          chunks.push(chunk)
        }
        if (!response.complete) throw new Error("Incomplete download")
        const metadata = new Headers()
        for (const [name, values] of Object.entries(response.headersDistinct)) {
          for (const value of values ?? []) metadata.append(name, value)
        }
        const bytes = [204, 205, 304].includes(status) ? null : new Uint8Array(Buffer.concat(chunks, size))
        return new Response(bytes, { status, headers: metadata })
      }
      read().then(resolve, reject)
    })
  })
}
