import { $ } from "bun"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"

// `cap run android` shells out to native-run, which reports a missing toolchain as
// "native-run failed with error" with an empty body, and Gradle reports a missing JDK as a stack
// trace about a stub `java`. Every check below exists to turn one of those into the one sentence
// that fixes it — and, where the answer is just "these variables were not exported", to export
// them for the build instead of failing at all.

const dir = path.resolve(import.meta.dirname, "..")

function fail(message: string): never {
  console.error(`\nandroid: ${message}\n`)
  process.exit(1)
}

async function exists(target: string) {
  return await fs.access(target).then(
    () => true,
    () => false,
  )
}

const JDK_CANDIDATES = [
  "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
  "/opt/android-studio/jbr",
  path.join(os.homedir(), "android-studio/jbr"),
]

/** macOS ships a `/usr/bin/java` stub that only prints "Unable to locate a Java Runtime", and
 *  JAVA_HOME can point at a JRE, so a candidate counts only once it has a compiler in it. */
async function findJdk() {
  const fromEnv = process.env.JAVA_HOME
  if (fromEnv && (await exists(path.join(fromEnv, "bin/javac")))) return fromEnv
  for (const candidate of JDK_CANDIDATES) {
    if (await exists(path.join(candidate, "bin/javac"))) return candidate
  }
  if (fromEnv) fail(`JAVA_HOME is ${fromEnv}, which has no bin/javac. Point it at a JDK 21 install.`)
  return fail(
    "No JDK found. Android Studio ships one; export JAVA_HOME=/Applications/Android Studio.app/Contents/jbr/Contents/Home",
  )
}

/** Gradle reads sdk.dir from android/local.properties when ANDROID_HOME is not exported, so both
 *  are honoured here, then the platform default. platform-tools/adb is the marker, because that is
 *  the one directory everything downstream needs. */
async function findSdk() {
  const fromProperties = await fs
    .readFile(path.join(dir, "android/local.properties"), "utf8")
    .then((text) => text.match(/^\s*sdk\.dir\s*=\s*(.+)$/m)?.[1]?.trim())
    .catch(() => undefined)
  const fallback =
    process.platform === "darwin"
      ? path.join(os.homedir(), "Library/Android/sdk")
      : path.join(os.homedir(), "Android/Sdk")
  const candidates = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, fromProperties, fallback]
  for (const candidate of candidates) {
    if (candidate && (await exists(path.join(candidate, "platform-tools/adb")))) return candidate
  }
  return fail(
    `No Android SDK found. Install one from Android Studio, then export ANDROID_HOME or set sdk.dir in ${path.join(dir, "android/local.properties")}.`,
  )
}

/** The `android { compileSdk }` of the generated project. Gradle needs that exact platform
 *  installed; an absent one fails the build long before native-run is reached. */
async function compileSdk() {
  const text = await fs.readFile(path.join(dir, "android/variables.gradle"), "utf8").catch(() => "")
  return text.match(/compileSdkVersion\s*=\s*(\d+)/)?.[1]
}

/** An attached device wins over an emulator, the same order native-run picks in. Returning the id
 *  rather than letting native-run choose keeps a second, unrelated device from being launched on. */
async function findTarget(sdk: string) {
  const listed = await $`${path.join(sdk, "platform-tools/adb")} devices`.nothrow().quiet()
  const attached = listed.stdout
    .toString()
    .split("\n")
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .find(([, state]) => state === "device")
  if (attached?.[0]) return { id: attached[0], kind: "device" as const }
  const avds = await $`${path.join(sdk, "emulator/emulator")} -list-avds`.nothrow().quiet()
  const name = avds.stdout
    .toString()
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.includes(" "))
  if (name) return { id: name, kind: "emulator" as const }
  return undefined
}

const jdk = await findJdk()
const sdk = await findSdk()

const api = await compileSdk()
if (api && !(await exists(path.join(sdk, `platforms/android-${api}`)))) {
  fail(
    `The SDK at ${sdk} has no platforms/android-${api}, which android/variables.gradle compiles against.\n` +
      `  Install it in Android Studio (Settings > Languages & Frameworks > Android SDK), or:\n` +
      `    sdkmanager "platforms;android-${api}" "build-tools;${api}.0.0"`,
  )
}
// Gradle can download a missing build-tools itself, so this is only worth a line of warning.
if (api && !(await exists(path.join(sdk, `build-tools/${api}.0.0`)))) {
  console.warn(`android: build-tools/${api}.0.0 is not installed; Gradle will try to fetch it.`)
}

const target = await findTarget(sdk)
if (!target) {
  fail(
    "No device or emulator to run on.\n" +
      "  Device: enable Developer options > USB debugging, plug it in, and accept the prompt.\n" +
      "  Emulator: create one in Android Studio (Device Manager), or:\n" +
      `    sdkmanager "system-images;android-${api ?? 35};google_apis;${process.arch === "arm64" ? "arm64-v8a" : "x86_64"}"\n` +
      `    avdmanager create avd -n trapgaint -k "system-images;android-${api ?? 35};google_apis;${process.arch === "arm64" ? "arm64-v8a" : "x86_64"}"`,
  )
}

// Exported for the child processes rather than left to the shell, so a working launch does not
// depend on the user's profile having any of this in it.
const env = {
  ...process.env,
  JAVA_HOME: jdk,
  ANDROID_HOME: sdk,
  ANDROID_SDK_ROOT: sdk,
  PATH: [
    path.join(sdk, "platform-tools"),
    path.join(sdk, "emulator"),
    path.join(sdk, "cmdline-tools/latest/bin"),
    process.env.PATH,
  ]
    .filter(Boolean)
    .join(path.delimiter),
}

console.log(`android: jdk ${jdk}`)
console.log(`android: sdk ${sdk}`)
console.log(`android: ${target.kind} ${target.id}`)

const sync = await $`bun run sync`.cwd(dir).env(env).nothrow()
if (sync.exitCode !== 0) process.exit(sync.exitCode)

const run = await $`${path.join(dir, "node_modules/.bin/cap")} run android --target ${target.id}`
  .cwd(dir)
  .env(env)
  .nothrow()
process.exit(run.exitCode)
