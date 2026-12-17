import { $ } from "bun"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"

// npm publishes its full dependency tree. Copy the pinned package, never the host's
// installation or user config. JS and JSON suffice for npm's pure JavaScript tools.
export async function stageNpm(target: string) {
  const root = path.dirname(Bun.resolveSync("npm/package.json", import.meta.dirname))
  await fs.cp(root, target, {
    recursive: true,
    filter: async (file) => {
      const name = path.basename(file)
      if (name.startsWith(".") || ["docs", "man"].includes(name)) return false
      const stat = await fs.lstat(file)
      return stat.isDirectory() || (stat.isFile() && /(?:\.[cm]?js$|\.json$|^licen[cs]e\b|^notice\b)/i.test(name))
    },
  })
  for (const file of ["bin/npm-cli.js", "bin/npx-cli.js", "node_modules/@npmcli/arborist/package.json"]) {
    if (!(await Bun.file(path.join(target, file)).exists())) throw new Error("Missing bundled npm file " + file)
  }
}

const triples: Record<string, string> = {
  "arm64-v8a": "aarch64-linux-android",
  "armeabi-v7a": "armv7a-linux-androideabi",
  x86_64: "x86_64-linux-android",
  x86: "i686-linux-android",
}

export async function buildLauncher(abi: string, output: string) {
  if (!Object.hasOwn(triples, abi)) throw new Error("Unsupported Android runtime ABI " + abi)
  const platform = process.platform
  const home = os.homedir()
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || (platform === "darwin"
    ? path.join(home, "Library/Android/sdk")
    : platform === "win32" ? path.join(home, "AppData/Local/Android/Sdk") : path.join(home, "Android/Sdk"))
  const ndk = process.env.ANDROID_NDK_HOME || process.env.ANDROID_NDK_ROOT || path.join(sdk, "ndk/28.2.13676358")
  const host = platform === "win32" ? "windows" : platform
  const compiler = path.join(ndk, "toolchains/llvm/prebuilt", host + "-x86_64", platform === "win32" ? "bin/clang.exe" : "bin/clang")
  if (!(await Bun.file(compiler).exists())) {
    throw new Error("Install Android NDK 28.2.13676358 or set ANDROID_NDK_HOME to build npm for " + abi)
  }
  const source = path.join(import.meta.dirname, "../android-template/npm.c")
  const target = "--target=" + triples[abi] + "24"
  await $`${compiler} ${target} -O2 -Wall -Werror -fPIE -pie -s -Wl,-z,max-page-size=16384 -o ${output} ${source}`
}
