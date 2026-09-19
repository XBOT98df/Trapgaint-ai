import { expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import path from "node:path"
import { verifyUpdateManifests } from "./verify-update-manifests"

async function fixture() {
  const root = await mkdtemp(path.join(import.meta.dirname, ".manifest-test-"))
  const dmg = Buffer.alloc(1024)
  dmg.write("koly", 512)
  const assets = {
    "trapgaint-desktop-win-x64.exe": Buffer.from("MZinstaller"),
    "trapgaint-desktop-mac-arm64.zip": Buffer.from("PK\x03\x04installer"),
    "trapgaint-desktop-mac-arm64.dmg": dmg,
  }
  for (const [name, data] of Object.entries(assets)) await Bun.write(path.join(root, name), data)
  const entry = (name: keyof typeof assets) => ({
    url: String(name),
    size: assets[name].length,
    sha512: createHash("sha512").update(assets[name]).digest("base64"),
  })
  const windows = entry("trapgaint-desktop-win-x64.exe")
  const mac = entry("trapgaint-desktop-mac-arm64.zip")
  const manifests = {
    "latest.yml": { version: "1.0.6", files: [windows], path: windows.url, sha512: windows.sha512 },
    "latest-mac.yml": { version: "1.0.6", files: [mac, entry("trapgaint-desktop-mac-arm64.dmg")], path: mac.url, sha512: mac.sha512 },
  }
  for (const [name, data] of Object.entries(manifests)) await Bun.write(path.join(root, name), Bun.YAML.stringify(data))
  return { root, manifests }
}

test("accepts matching versions and exact installer checksums", async () => {
  const data = await fixture()
  try {
    await verifyUpdateManifests(data.root, "1.0.6")
  } finally {
    await rm(data.root, { recursive: true, force: true })
  }
})

for (const change of ["version", "url", "checksum", "size", "duplicate", "primary"] as const) {
  test(`rejects an invalid ${change} in update metadata`, async () => {
    const data = await fixture()
    try {
      const manifest = data.manifests["latest.yml"]
      if (change === "version") manifest.version = "1.0.5"
      if (change === "url") manifest.files[0].url = "../private-source.zip"
      if (change === "checksum") manifest.files[0].sha512 = "wrong"
      if (change === "size") manifest.files[0].size = 1
      if (change === "duplicate") manifest.files.push(manifest.files[0])
      if (change === "primary") manifest.path = "private-source.zip"
      await Bun.write(path.join(data.root, "latest.yml"), Bun.YAML.stringify(manifest))
      await expect(verifyUpdateManifests(data.root, "1.0.6")).rejects.toThrow()
    } finally {
      await rm(data.root, { recursive: true, force: true })
    }
  })
}
