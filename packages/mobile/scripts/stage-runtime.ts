// Puts a Node-for-Android runtime where the build expects it, after checking a phone could run it.
//
// The build's contract is one file: android-runtime/<abi>/libnode.so, a Node *program* for the
// device's ABI, which scripts/prebuild.ts copies into the generated project's jniLibs. Getting that
// wrong is easy and expensive to discover — a JNI libnode.so (what nodejs-mobile ships) and a build
// for another architecture are both "Exec format error", on the device, long after the download. So
// this reads the ELF header of whatever was downloaded and refuses the file here if Android would
// refuse it there.
//
// Whatever else the runtime links against is staged beside it, under android-runtime/<abi>/lib/.
// prebuild.ts ships that directory as an asset rather than as more jniLibs, because Android only
// extracts files named lib*.so and a real distribution's libraries are versioned
// (libicuuc.so.76); the plugin puts the staged directory on the runtime's LD_LIBRARY_PATH.
//
//   bun run runtime ~/Downloads/nodejs_22.14.0_aarch64.deb
//   bun run runtime https://packages.termux.dev/apt/termux-main/pool/main/n/nodejs/<file>.deb
//
// More than one artifact may be given: the program comes from whichever has it, the libraries from
// all of them, which is how a distribution splits them across packages. The URL form is for a machine
// with network access; no build step in this repository downloads a binary on its own.

import { $ } from "bun"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import { isExecutable, readElf, type Elf } from "./elf"

/** Libraries every Android device already has, so a DT_NEEDED naming one of these needs nothing
 *  staged. Anything outside this list has to arrive with the runtime — including libc++_shared.so,
 *  which is the NDK's and not the platform's. */
const BIONIC = new Set([
  "libc.so",
  "libm.so",
  "libdl.so",
  "libz.so",
  "liblog.so",
  "libstdc++.so",
  "ld-android.so",
  "libandroid.so",
  "libnativewindow.so",
  "libEGL.so",
  "libGLESv1_CM.so",
  "libGLESv2.so",
  "libGLESv3.so",
  "libjnigraphics.so",
  "libOpenSLES.so",
  "libOpenMAXAL.so",
  "libaaudio.so",
  "libvulkan.so",
  "libmediandk.so",
  "libcamera2ndk.so",
  "libneuralnetworks.so",
])

const dir = path.resolve(import.meta.dirname, "..")
const sources = process.argv.slice(2)
if (sources.length === 0) usage()
const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "trapgaint-runtime-"))
try {
  const trees: Array<string> = []
  for (const [index, input] of sources.entries()) {
    trees.push(await materialise(input, path.join(scratch, String(index))))
  }
  await stage(await inspect(trees))
} catch (error) {
  console.error(`error: ${message(error)}`)
  process.exitCode = 1
} finally {
  await fs.rm(scratch, { recursive: true, force: true })
}

/** A local directory holding the artifact's files, or the bare binary itself. */
async function materialise(input: string, temporary: string) {
  let file = input
  await fs.mkdir(temporary, { recursive: true })
  if (/^https?:\/\//.test(input)) {
    const response = await fetch(input)
    if (!response.ok) throw new Error(`${input} → ${response.status} ${response.statusText}`)
    file = path.join(temporary, path.basename(new URL(input).pathname) || "download")
    await Bun.write(file, response)
    console.log(`downloaded ${path.basename(file)}, ${size((await fs.stat(file)).size)}`)
  }
  const stat = await fs.stat(file).catch(() => undefined)
  if (!stat) throw new Error(`no such file: ${file}`)
  if (stat.isDirectory()) return file
  return extract(file, path.join(temporary, "tree"))
}

/** The formats a Node build for Android is actually distributed in. Anything unrecognised is taken
 *  to be the binary itself, which the ELF check then either accepts or explains. */
async function extract(file: string, into: string) {
  const name = file.toLowerCase()
  const archive = /\.(deb|zip|tar|tar\.gz|tgz|tar\.xz|txz|tar\.bz2|tar\.zst)$/.test(name)
  if (!archive) return file
  await fs.mkdir(into, { recursive: true })
  if (name.endsWith(".zip")) {
    await $`unzip -q -o ${file} -d ${into}`.quiet()
    return into
  }
  if (!name.endsWith(".deb")) {
    await $`tar -xf ${file} -C ${into}`.quiet()
    return into
  }
  const data = await debData(file, into)
  await $`tar -xf ${data} -C ${into}`.quiet()
  await fs.rm(data, { force: true })
  return into
}

/** A .deb is an ar archive of three members, and the files are in the data one. Parsed here rather
 *  than shelled out to `ar`, whose macOS build wants a cache directory it does not always have.
 *  Debian member names are short, so none of GNU ar's long-name indirection applies. */
async function debData(file: string, into: string) {
  const bytes = await fs.readFile(file)
  const text = (from: number, to: number) => new TextDecoder().decode(bytes.subarray(from, to))
  if (text(0, 8) !== "!<arch>\n") throw new Error(`${path.basename(file)} is not an ar archive`)
  for (let at = 8; at + 60 <= bytes.length; ) {
    const name = text(at, at + 16)
      .trim()
      .replace(/\/$/, "")
    const size = Number.parseInt(text(at + 48, at + 58).trim(), 10)
    if (!Number.isFinite(size) || size < 0) throw new Error(`${path.basename(file)} is malformed`)
    const start = at + 60
    if (name.startsWith("data.tar")) {
      const member = path.join(into, name)
      await fs.writeFile(member, bytes.subarray(start, start + size))
      return member
    }
    at = start + size + (size % 2)
  }
  throw new Error(`${path.basename(file)} has no data.tar member`)
}
/** Picks the runtime out of the artifacts and reads everything it will need at run time. Several are
 *  allowed because a distribution splits the runtime and its libraries across packages: the program
 *  comes from whichever one has it, the libraries from all of them. */
async function inspect(trees: Array<string>) {
  const candidates: Array<{ file: string; elf: Elf }> = []
  const libraries: Array<{ file: string; elf: Elf }> = []
  const rejected: Array<string> = []
  for (const tree of trees) {
    // A file handed over on its own is the runtime whatever it is called; inside an extracted tree only
    // the two names the distributions use are, so an artifact's other binaries are left alone.
    const single = !(await fs.lstat(tree)).isDirectory()
    for (const file of await walk(tree)) {
      const name = path.basename(file)
      const runtime = single || name === "node" || name === "libnode.so"
      if (!runtime && !name.includes(".so")) continue
      let elf: Elf
      try {
        elf = readElf(await fs.readFile(file))
      } catch (unusable) {
        // A shell wrapper named node, a .so.debug, a Mach-O build for the desktop by mistake.
        if (runtime) rejected.push(`${name} is ${message(unusable)}`)
        continue
      }
      if (!isExecutable(elf)) libraries.push({ file, elf })
      else if (elf.abi) candidates.push({ file, elf })
      else if (runtime) rejected.push(`${name} is built for ELF machine ${elf.machine}, not an Android ABI`)
    }
  }
  const chosen = candidates[0]
  if (!chosen) throw new Error(explain(libraries, rejected))
  return { program: chosen.file, elf: chosen.elf, libraries }
}

/** Why the artifacts have no runtime in them — in the terms of the mistake that was actually made. */
function explain(libraries: Array<{ file: string; elf: Elf }>, rejected: Array<string>) {
  if (rejected[0]) return rejected[0]
  const named =
    libraries.find(({ file }) => ["node", "libnode.so"].includes(path.basename(file))) ??
    (libraries.length === 1 ? libraries[0] : undefined)
  if (named) {
    return (
      `${path.basename(named.file)} is a shared library, not a program: it has no entry point.` +
      " nodejs-mobile ships its libnode.so for JNI, which needs a native shim compiled against the" +
      " NDK; this build execs the runtime as a child process, so it needs a node binary built for" +
      " bionic — a Termux nodejs package is one."
    )
  }
  return `found no node or libnode.so for an Android ABI in ${sources.join(", ")}`
}

async function walk(root: string): Promise<Array<string>> {
  if (!(await fs.lstat(root)).isDirectory()) return [root]
  const found: Array<string> = []
  for (const entry of await fs.readdir(root, { withFileTypes: true })) {
    const at = path.join(root, entry.name)
    found.push(...(entry.isDirectory() ? await walk(at) : [at]))
  }
  return found
}

type Staging = { program: string; elf: Elf; libraries: Array<{ file: string; elf: Elf }> }

/** Writes the runtime and its libraries into android-runtime/<abi>/, replacing whatever was there:
 *  a half-replaced runtime — a new binary beside an old distribution's libraries — is the kind of
 *  thing that only fails once it is inside an APK. */
async function stage({ program, elf, libraries }: Staging) {
  const abi = elf.abi!
  const target = path.join(dir, "android-runtime", abi)
  await fs.rm(target, { recursive: true, force: true })
  await fs.mkdir(path.join(target, "lib"), { recursive: true })
  const binary = path.join(target, "libnode.so")
  await fs.copyFile(program, binary)
  await fs.chmod(binary, 0o755)

  const rows: Array<[string, number]> = [["libnode.so", (await fs.stat(binary)).size]]
  const staged = new Set<string>()
  const needed = new Set(elf.needed)
  for (const library of libraries) {
    const name = path.basename(library.file)
    // Only this ABI's: an artifact can carry several, and a library for the wrong architecture on
    // LD_LIBRARY_PATH is a dlopen failure with a confusing message rather than a missing file.
    if (library.elf.abi !== abi || staged.has(name)) continue
    const at = path.join(target, "lib", name)
    // copyFile follows symlinks, so a versioned soname and the unversioned link to it both become
    // real files — assets cannot be symlinks, and DT_NEEDED can name either.
    await fs.copyFile(library.file, at).catch(() => undefined)
    const stat = await fs.stat(at).catch(() => undefined)
    if (!stat) continue
    staged.add(name)
    for (const dependency of library.elf.needed) needed.add(dependency)
    rows.push([`lib/${name}`, stat.size])
  }

  const width = Math.max(...rows.map(([name]) => name.length))
  console.log(`staged ${path.relative(process.cwd(), target)}`)
  for (const [name, bytes] of rows) console.log(`  ${name.padEnd(width)}  ${size(bytes).padStart(9)}`)
  report(
    abi,
    elf,
    [...needed].filter((name) => !BIONIC.has(name) && !staged.has(name)),
  )
}

/** The whole point of reading DT_NEEDED here: a library the runtime will look for and not find is a
 *  dlopen failure on the device, and this is the last moment it costs nothing to fix. */
function report(abi: string, elf: Elf, missing: Array<string>) {
  const kind = elf.interpreter ? `dynamically linked (${elf.interpreter})` : "statically linked"
  console.log(`  ${abi} program, ${kind}`)
  if (missing.length === 0) {
    console.log("every library it loads is either staged here or part of Android")
    console.log("next: bun run --filter @trapgaint-ai/mobile android")
    return
  }
  const one = missing.length === 1
  console.log("")
  console.log(
    `${missing.length} ${one ? "library it loads is" : "libraries it loads are"} neither staged` +
      ` here nor part of Android: ${missing.join(", ")}`,
  )
  console.log(
    `Whichever distribution built this node ships ${one ? "it" : "them"} in` +
      ` ${one ? "a package of its own" : "packages of their own"}. Pass ${one ? "it" : "them"} in the` +
      ` same command — android-runtime/${abi}/ is rewritten on every run, so a file added to it` +
      ` between runs does not survive:`,
  )
  console.log(`  bun run runtime ${sources.join(" ")} <package> …`)
  process.exitCode = 1
}

function size(bytes: number) {
  if (bytes >= 1 << 20) return `${(bytes / (1 << 20)).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function usage(): never {
  console.error(
    [
      "usage: bun run runtime <file | url | directory> …",
      "",
      "Stages a Node build for Android at android-runtime/<abi>/libnode.so, with whatever it links",
      "against under android-runtime/<abi>/lib/. Takes a .deb, a tarball, a zip, an already extracted",
      "directory, or the bare binary — and refuses a file this project could not exec on a phone.",
      "",
      "Several artifacts may be given at once: the program comes from whichever one has it, the",
      "libraries from all of them. That is how a distribution ships them — node in one package, ICU",
      "and libc++ in others — and every run rewrites the directory, so they go in one command.",
    ].join("\n"),
  )
  process.exit(1)
}
