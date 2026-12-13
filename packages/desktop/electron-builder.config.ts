import { execFile } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import type { Configuration } from "electron-builder"
import { githubUpdates } from "./src/main/updater-feed"

const execFileAsync = promisify(execFile)
const packageDir = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(packageDir, "../..")
const signScript = path.join(rootDir, "script", "sign-windows.ps1")
// The Electron 42 packaging update briefly installed Linux launchers/icons under
// "trapgaint-desktop". Keep that hidden desktop entry around so existing GNOME/KDE
// pins still resolve after the canonical app id changes back to ai.trapgaint.desktop.
const legacyDesktopEntry = path.join(packageDir, "resources", "linux", "trapgaint-desktop.desktop")
const legacyDesktopEntryFpm = `${legacyDesktopEntry}=/usr/share/applications/trapgaint-desktop.desktop`

const metainfoFpm = (appId: string) =>
  `${path.join(packageDir, "resources", `${appId}.metainfo.xml`)}=/usr/share/metainfo/${appId}.metainfo.xml`

async function signWindows(configuration: { path: string }) {
  if (process.platform !== "win32") return
  if (process.env.GITHUB_ACTIONS !== "true") return
  if (process.env.TRAPGAINT_UNSIGNED === "true") return

  await execFileAsync(
    "pwsh",
    ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", signScript, configuration.path],
    { cwd: rootDir },
  )
}

const channel = (() => {
  const raw = process.env.TRAPGAINT_CHANNEL
  if (raw === "dev" || raw === "beta" || raw === "prod") return raw
  return "dev"
})()

const unsigned = process.env.TRAPGAINT_UNSIGNED === "true"
const publisher = (channel: "beta" | "latest") => ({
  ...githubUpdates,
  channel,
})

const APP_IDS = {
  dev: "ai.trapgaint.desktop.dev",
  beta: "ai.trapgaint.desktop.beta",
  prod: "ai.trapgaint.desktop",
} as const

const getBase = (appId: string): Configuration => ({
  artifactName: "trapgaint-desktop-${os}-${arch}.${ext}",
  directories: {
    output: "dist",
    buildResources: "resources",
  },
  // Linux launchers are .desktop files, so this is the desktop file name,
  // not just the app id. For prod, app id "ai.trapgaint.desktop" becomes
  // "ai.trapgaint.desktop.desktop".
  // https://developer.gnome.org/documentation/guidelines/maintainer/integrating.html
  // https://www.electron.build/docs/linux/
  extraMetadata: {
    desktopName: `${appId}.desktop`,
  },
  // ASAR is an archive, not encryption. Ship runtime assets only; never source/debug material.
  asar: true,
  files: [
    "out/**/*",
    "resources/icons/**/*",
    "resources/*.metainfo.xml",
    "resources/entitlements.plist",
    "resources/linux/*.desktop",
    "!**/*.{map,ts,tsx,mts,cts,jsx,swift,c,cc,cpp,cxx,h,hpp,m,mm,rs,py,pdb,o,obj,a,pem,key,p12,pfx}",
    "!**/*.map",
    "!**/*.ts",
    "!**/*.tsx",
    "!**/*.dSYM{,/**/*}",
    "!**/.{git,github,workbuddy-ai}{,/**/*}",
    "!**/.env{,.*}",
    "!**/.npmrc",
  ],
  extraResources: [
    {
      from: "native/",
      to: "native/",
      // No declarations or Swift build tree (sources, objects, module/debug files).
      filter: ["index.js", "build/Release/mac_window.node"],
    },
  ],
  mac: {
    category: "public.app-category.developer-tools",
    icon: `resources/icons/icon.icns`,
    // Apple silicon needs a valid bundle signature even without a Developer ID.
    identity: unsigned ? "-" : undefined,
    extraResources: [{ from: "resources/Credits.html", to: "Credits.html" }],
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: "resources/entitlements.plist",
    entitlementsInherit: "resources/entitlements.plist",
    notarize: !unsigned,
    target: ["dmg", "zip"],
  },
  dmg: {
    sign: !unsigned,
  },
  protocols: {
    name: "TrapGaint",
    schemes: ["trapgaint"],
  },
  win: {
    icon: `resources/icons/icon.ico`,
    signtoolOptions: {
      sign: signWindows,
    },
    target: ["nsis"],
    verifyUpdateCodeSignature: false,
  },
  nsis: {
    oneClick: true,
    perMachine: false,
    installerIcon: `resources/icons/icon.ico`,
    installerHeaderIcon: `resources/icons/icon.ico`,
  },
  linux: {
    icon: `resources/icons`,
    category: "Development",
    executableName: appId,
    desktop: {
      entry: {
        // Match the installed .desktop file and hicolor icon basename so
        // Linux shells can associate the running Electron window with its launcher.
        StartupWMClass: appId,
      },
    },
    target: ["AppImage", "deb", "rpm"],
  },
})

function getConfig() {
  const appId = APP_IDS[channel]
  const base = getBase(appId)

  switch (channel) {
    case "dev": {
      return {
        ...base,
        appId,
        productName: "TrapGaint Dev",
        deb: { fpm: [metainfoFpm(appId)] },
        rpm: { packageName: "trapgaint-dev", fpm: [metainfoFpm(appId)] },
      }
    }
    case "beta": {
      return {
        ...base,
        appId,
        productName: "TrapGaint Beta",
        protocols: { name: "TrapGaint Beta", schemes: ["trapgaint"] },
        publish: publisher("beta"),
        deb: { fpm: [metainfoFpm(appId)] },
        rpm: { packageName: "trapgaint-beta", fpm: [metainfoFpm(appId)] },
      }
    }
    case "prod": {
      return {
        ...base,
        appId,
        productName: "TrapGaint",
        protocols: { name: "TrapGaint", schemes: ["trapgaint"] },
        publish: publisher("latest"),
        deb: { fpm: [metainfoFpm(appId), legacyDesktopEntryFpm] },
        rpm: { packageName: "trapgaint", fpm: [metainfoFpm(appId), legacyDesktopEntryFpm] },
      }
    }
  }
}

export default getConfig()
