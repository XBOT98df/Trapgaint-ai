import { expect, test } from "bun:test"
import type { Configuration } from "electron-builder"

const legacyDesktopEntry = "resources/linux/trapgaint-desktop.desktop"

const channels = [
  { channel: "dev", appId: "ai.trapgaint.desktop.dev" },
  { channel: "beta", appId: "ai.trapgaint.desktop.beta" },
  { channel: "prod", appId: "ai.trapgaint.desktop" },
] as const

for (const channel of channels) {
  test(`uses one Linux desktop identity for ${channel.channel}`, async () => {
    const previous = process.env.TRAPGAINT_CHANNEL
    process.env.TRAPGAINT_CHANNEL = channel.channel

    const module = await import(`./electron-builder.config.ts?channel=${channel.channel}`)
    const config = module.default as Configuration

    if (previous === undefined) delete process.env.TRAPGAINT_CHANNEL
    else process.env.TRAPGAINT_CHANNEL = previous

    expect(config.appId).toBe(channel.appId)
    expect(config.extraMetadata?.desktopName).toBe(`${channel.appId}.desktop`)
    expect(config.linux?.executableName).toBe(channel.appId)
    expect(config.linux?.desktop?.entry?.StartupWMClass).toBe(channel.appId)
    expect(config.deb?.fpm).toContainEqual(expect.stringContaining(`/usr/share/metainfo/${channel.appId}.metainfo.xml`))
    expect(config.rpm?.fpm).toContainEqual(expect.stringContaining(`/usr/share/metainfo/${channel.appId}.metainfo.xml`))
  })
}

test("publishes beta and production updates from the configured repository", async () => {
  const previous = process.env.TRAPGAINT_CHANNEL

  process.env.TRAPGAINT_CHANNEL = "beta"
  const beta = (await import("./electron-builder.config.ts?publish=beta")).default as Configuration
  process.env.TRAPGAINT_CHANNEL = "prod"
  const prod = (await import("./electron-builder.config.ts?publish=prod")).default as Configuration

  if (previous === undefined) delete process.env.TRAPGAINT_CHANNEL
  else process.env.TRAPGAINT_CHANNEL = previous

  expect(beta.publish).toMatchObject({ provider: "github", owner: "XBOT98df", repo: "Trapgaint-updates", channel: "beta" })
  expect(prod.publish).toMatchObject({ provider: "github", owner: "XBOT98df", repo: "Trapgaint-updates", channel: "latest" })
})

test("excludes source maps and TypeScript files from release packages", async () => {
  const config = (await import("./electron-builder.config.ts?source-excludes")).default as Configuration

  expect(config.asar).toBe(true)
  expect(config.files).toEqual(expect.arrayContaining(["!**/*.map", "!**/*.ts", "!**/*.tsx"]))
  expect(config.files).not.toContain("resources/**/*")
  expect(config.files).toContainEqual(expect.stringContaining("mts,cts"))
  const resources = Array.isArray(config.extraResources) ? config.extraResources : []
  expect(resources).toContainEqual({
    from: "native/",
    to: "native/",
    filter: ["index.js", "build/Release/mac_window.node"],
  })
})

test("keeps a hidden prod launcher for old Linux pins", async () => {
  const previous = process.env.TRAPGAINT_CHANNEL
  process.env.TRAPGAINT_CHANNEL = "prod"

  const module = await import("./electron-builder.config.ts?compat=prod")
  const config = module.default as Configuration

  if (previous === undefined) delete process.env.TRAPGAINT_CHANNEL
  else process.env.TRAPGAINT_CHANNEL = previous

  expect(
    config.deb?.fpm?.some((entry) =>
      entry.endsWith("trapgaint-desktop.desktop=/usr/share/applications/trapgaint-desktop.desktop"),
    ),
  ).toBe(true)
  expect(
    config.rpm?.fpm?.some((entry) =>
      entry.endsWith("trapgaint-desktop.desktop=/usr/share/applications/trapgaint-desktop.desktop"),
    ),
  ).toBe(true)

  const desktop = await Bun.file(legacyDesktopEntry).text()
  expect(desktop).toContain("Exec=/opt/TrapGaint/ai.trapgaint.desktop %U")
  expect(desktop).toContain("Icon=ai.trapgaint.desktop")
  expect(desktop).toContain("StartupWMClass=ai.trapgaint.desktop")
  expect(desktop).toContain("NoDisplay=true")
})

// The backend is the bundle in out/main/chunks that src/main/sidecar.ts loads in a
// utilityProcess, so no channel ships a separate CLI executable to start it with.
for (const channel of ["dev", "beta", "prod"] as const) {
  test(`ships no separate CLI executable in ${channel} builds`, async () => {
    const previous = process.env.TRAPGAINT_CHANNEL
    process.env.TRAPGAINT_CHANNEL = channel
    const module = await import(`./electron-builder.config.ts?no-cli-resource=${channel}`)
    const config = module.default as Configuration
    if (previous === undefined) delete process.env.TRAPGAINT_CHANNEL
    else process.env.TRAPGAINT_CHANNEL = previous

    const resources = Array.isArray(config.extraResources) ? config.extraResources : []
    expect(
      resources.some(
        (entry) =>
          typeof entry === "object" && entry.filter?.some?.((glob) => String(glob).includes("trapgaint-cli")),
      ),
    ).toBe(false)
    expect(config.files).not.toContainEqual(expect.stringContaining("trapgaint-cli"))
  })
}
