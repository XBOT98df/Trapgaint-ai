import { describe, expect, test } from "bun:test"
import { X509Certificate } from "node:crypto"
import { rootCertificates } from "node:tls"
import { issuerChain } from "@trapgaint-ai/core/issuer-chain"

const now = Date.UTC(2026, 11, 15)
const roots = rootCertificates.filter((pem) => new X509Certificate(pem).subject.includes("ISRG Root"))

describe("issuer chain completion", () => {
  test("only supplies intermediates signed by an already trusted authority", () => {
    expect(issuerChain([], now)).toEqual([])
    const chain = issuerChain(roots, now)
    expect(chain).toHaveLength(2)
    for (const pem of chain) {
      const cert = new X509Certificate(pem)
      expect(cert.ca).toBe(true)
      expect(cert.subject).not.toEqual(cert.issuer)
      expect(issuerChain(roots.filter((root) => new X509Certificate(root).subject !== cert.issuer), now)).not.toContain(pem)
    }
  })
  test("excludes expired and future issuers", () => {
    expect(issuerChain(roots, Date.UTC(2025, 1))).toEqual([])
    expect(issuerChain(roots, Date.UTC(2033, 1))).toEqual([])
  })
})
