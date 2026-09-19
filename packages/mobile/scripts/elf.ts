// What an Android build can actually exec, read out of the file rather than assumed.
//
// The contract in android-template/README.md is one file — a Node program for the device's ABI at
// jniLibs/<abi>/libnode.so — and the two ways to get it wrong both fail the same way at runtime:
// a JNI shared library (what nodejs-mobile ships) and a build for another architecture are both
// "Exec format error" from ProcessBuilder, hours after the mistake was made. This reads the ELF
// header instead, so scripts/stage-runtime.ts can refuse the file while it is still on the desktop.

/** ELF e_machine values, mapped to the jniLibs directory Android extracts them into. */
const ABI: Record<number, string> = {
  183: "arm64-v8a",
  40: "armeabi-v7a",
  62: "x86_64",
  3: "x86",
}

const PT_INTERP = 3
const PT_DYNAMIC = 2
const PT_LOAD = 1
const DT_NULL = 0
const DT_NEEDED = 1
const DT_STRTAB = 5
const DT_FLAGS_1 = 0x6ffffffb
const DF_1_PIE = 0x08000000

export type Elf = {
  /** The jniLibs directory this file belongs in, or undefined for an architecture Android has no
   *  name for — which is itself a reason to reject the file. */
  abi?: string
  machine: number
  bits: 32 | 64
  /** ET_EXEC or ET_DYN. Every modern executable is ET_DYN, the same as a shared library. */
  type: number
  entry: number
  /** A dynamically linked program has an interpreter; a shared library does not. */
  interpreter?: string
  /** Set by the linker on a position-independent executable, which is how a static one — with no
   *  interpreter to name — can still be told apart from a library. */
  pie: boolean
  /** DT_NEEDED, in order. What the file will try to dlopen the moment it runs. */
  needed: Array<string>
}

/** Reads the header, program headers and dynamic section. Throws only when the bytes are not an ELF
 *  file at all; everything else a caller might want to reject on is reported as a value. */
export function readElf(bytes: Uint8Array): Elf {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < 64) throw new Error("too short to be an ELF file")
  if (bytes[0] !== 0x7f || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x46) {
    throw new Error("not an ELF file")
  }
  const bits = bytes[4] === 2 ? 64 : bytes[4] === 1 ? 32 : undefined
  if (!bits) throw new Error(`unknown ELF class ${bytes[4]}`)
  // Every Android ABI is little-endian, and a big-endian header would make every offset below wrong.
  if (bytes[5] !== 1) throw new Error("big-endian ELF files are not an Android ABI")

  const wide = bits === 64
  const read = (offset: number) => (wide ? Number(view.getBigUint64(offset, true)) : view.getUint32(offset, true))
  const type = view.getUint16(16, true)
  const machine = view.getUint16(18, true)
  const entry = read(24)
  const phoff = read(wide ? 32 : 28)
  const phentsize = view.getUint16(wide ? 54 : 42, true)
  const phnum = view.getUint16(wide ? 56 : 44, true)

  const loads: Array<{ offset: number; vaddr: number; size: number }> = []
  let interpreter: string | undefined
  let dynamic: { offset: number; size: number } | undefined
  for (let index = 0; index < phnum; index++) {
    const header = phoff + index * phentsize
    if (header + phentsize > bytes.length) break
    const kind = view.getUint32(header, true)
    const offset = read(header + (wide ? 8 : 4))
    const vaddr = read(header + (wide ? 16 : 8))
    const size = read(header + (wide ? 32 : 16))
    if (kind === PT_LOAD) loads.push({ offset, vaddr, size })
    if (kind === PT_DYNAMIC) dynamic = { offset, size }
    if (kind === PT_INTERP) interpreter = string(bytes, offset, size).replace(/\0[\s\S]*$/, "")
  }

  const dyn = dynamic ? entries(view, bytes, dynamic, wide) : { needed: [], flags1: 0, strtab: 0 }
  const strings = dyn.strtab ? fileOffset(loads, dyn.strtab) : undefined
  const needed = strings === undefined ? [] : dyn.needed.map((at) => string(bytes, strings + at).replace(/\0[\s\S]*$/, ""))


  return {
    abi: ABI[machine],
    machine,
    bits,
    type,
    entry,
    interpreter,
    pie: (dyn.flags1 & DF_1_PIE) !== 0,
    needed: needed.filter(Boolean),
  }
}

/** True for something the OS will start as a process. Both forms of ET_DYN are accepted — a
 *  dynamically linked executable, which names its interpreter, and a static PIE, which is marked as
 *  one — and a library, which is neither, is not. */
export function isExecutable(elf: Elf) {
  if (elf.entry === 0) return false
  if (elf.type === 2) return true
  return elf.type === 3 && (elf.interpreter !== undefined || elf.pie)
}

function entries(view: DataView, bytes: Uint8Array, dynamic: { offset: number; size: number }, wide: boolean) {
  const stride = wide ? 16 : 8
  const read = (offset: number) => (wide ? Number(view.getBigUint64(offset, true)) : view.getUint32(offset, true))
  const needed: Array<number> = []
  let flags1 = 0
  let strtab = 0
  for (let at = dynamic.offset; at + stride <= Math.min(bytes.length, dynamic.offset + dynamic.size); at += stride) {
    const tag = read(at)
    const value = read(at + stride / 2)
    if (tag === DT_NULL) break
    if (tag === DT_NEEDED) needed.push(value)
    if (tag === DT_STRTAB) strtab = value
    if (tag === DT_FLAGS_1) flags1 = value
  }
  return { needed, flags1, strtab }
}

/** DT_STRTAB is a virtual address; only the segment that maps it knows where that is in the file. */
function fileOffset(loads: Array<{ offset: number; vaddr: number; size: number }>, vaddr: number) {
  for (const load of loads) {
    if (vaddr >= load.vaddr && vaddr < load.vaddr + load.size) return load.offset + (vaddr - load.vaddr)
  }
  return undefined
}

function string(bytes: Uint8Array, at: number, limit = 4096) {
  return new TextDecoder().decode(bytes.subarray(at, Math.min(bytes.length, at + limit)))
}
