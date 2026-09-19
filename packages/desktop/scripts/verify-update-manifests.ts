import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { lstat } from "node:fs/promises"
import path from "node:path"

const manifests = {
  "latest.yml": ["trapgaint-desktop-win-x64.exe"],
  "latest-mac.yml": ["trapgaint-desktop-mac-arm64.zip", "trapgaint-desktop-mac-arm64.dmg"],
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid update manifest object")
  return value as Record<string, unknown>
}

export async function verifyUpdateManifests(root: string, version: string) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Production release requires a stable version")
  for (const [name, expected] of Object.entries(manifests)) {
    const manifest = record(Bun.YAML.parse(await Bun.file(path.join(root, name)).text()))
    if (manifest.version !== version) throw new Error(`${name}: version differs from desktop package`)
    if (!Array.isArray(manifest.files) || manifest.files.length !== expected.length)
      throw new Error(`${name}: incorrect installer count`)
    const entries = manifest.files.map(record)
    if (new Set(entries.map((entry) => entry.url)).size !== expected.length)
      throw new Error(`${name}: duplicate installer entry`)
    for (const entry of entries) {
      if (typeof entry.url !== "string" || !expected.includes(entry.url))
        throw new Error(`${name}: unexpected installer URL`)
      const file = path.join(root, entry.url)
      const info = await lstat(file)
      if (!info.isFile() || info.isSymbolicLink() || !info.size || entry.size !== info.size)
        throw new Error(`${name}: incorrect installer size`)
      const hash = createHash("sha512")
      for await (const chunk of createReadStream(file)) hash.update(chunk)
      if (entry.sha512 !== hash.digest("base64")) throw new Error(`${name}: installer checksum mismatch`)
      // Reject a renamed source file masquerading as an installer.
      const head = Buffer.from(await Bun.file(file).slice(0, 4).arrayBuffer())
      if (entry.url.endsWith(".exe") && head.subarray(0, 2).toString() !== "MZ")
        throw new Error(`${name}: invalid Windows installer`)
      if (entry.url.endsWith(".zip") && head.toString("hex") !== "504b0304")
        throw new Error(`${name}: invalid macOS ZIP`)
      if (entry.url.endsWith(".dmg")) {
        const footer = await Bun.file(file).slice(info.size - 512, info.size - 508).text()
        if (footer !== "koly") throw new Error(`${name}: invalid macOS disk image`)
      }
    }
    const primary = entries.find((entry) => entry.url === manifest.path)
    if (!primary || primary.url !== expected[0] || primary.sha512 !== manifest.sha512)
      throw new Error(`${name}: inconsistent primary installer`)
  }
}

if (import.meta.main) {
  const root = process.argv[2]
  if (!root) throw new Error("Usage: verify-update-manifests.ts <release-assets-directory>")
  const pkg = await Bun.file(new URL("../package.json", import.meta.url)).json()
  await verifyUpdateManifests(root, pkg.version)
  console.log("Update manifest versions, sizes, installer signatures, and SHA-512 checksums verified")
}
