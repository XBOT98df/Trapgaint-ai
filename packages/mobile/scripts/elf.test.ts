import { describe, expect, test } from "bun:test"
import { isExecutable, readElf } from "./elf"

// Synthetic ELF files, because the three cases that matter cannot be produced on this machine: a
// working aarch64 Node program, nodejs-mobile's JNI library, and a build for the wrong ABI. Only the
// header, program headers and dynamic section are real — that is all readElf looks at.

const HEADER = 64
const PHENT = 56
const INTERP_AT = 512
const DYNAMIC_AT = 1024
const STRINGS_AT = 2048
const STRINGS_VADDR = 0x2000

const AARCH64 = 183
const ET_EXEC = 2
const ET_DYN = 3

function build(options: {
  type: number
  machine?: number
  entry?: number
  interpreter?: string
  needed?: Array<string>
  pie?: boolean
}) {
  const bytes = new Uint8Array(4096)
  const view = new DataView(bytes.buffer)
  const encoder = new TextEncoder()
  bytes.set([0x7f, 0x45, 0x4c, 0x46, 2, 1, 1], 0)
  view.setUint16(16, options.type, true)
  view.setUint16(18, options.machine ?? AARCH64, true)
  view.setBigUint64(24, BigInt(options.entry ?? 0), true)
  view.setBigUint64(32, BigInt(HEADER), true)
  view.setUint16(52, HEADER, true)
  view.setUint16(54, PHENT, true)

  const headers: Array<{ kind: number; offset: number; vaddr: number; size: number }> = [
    { kind: 1, offset: STRINGS_AT, vaddr: STRINGS_VADDR, size: 0x1000 },
  ]

  // The string table DT_STRTAB points at, by virtual address: index 0 is always the empty string.
  let strings = 1
  const offsets = new Map<string, number>()
  for (const name of options.needed ?? []) {
    offsets.set(name, strings)
    bytes.set(encoder.encode(`${name}\0`), STRINGS_AT + strings)
    strings += name.length + 1
  }

  if (options.interpreter) {
    bytes.set(encoder.encode(`${options.interpreter}\0`), INTERP_AT)
    headers.push({ kind: 3, offset: INTERP_AT, vaddr: 0, size: options.interpreter.length + 1 })
  }

  const dynamic: Array<[number, number]> = (options.needed ?? []).map((name) => [1, offsets.get(name)!])
  dynamic.push([5, STRINGS_VADDR])
  if (options.pie) dynamic.push([0x6ffffffb, 0x08000000])
  dynamic.push([0, 0])
  dynamic.forEach(([tag, value], index) => {
    view.setBigUint64(DYNAMIC_AT + index * 16, BigInt(tag), true)
    view.setBigUint64(DYNAMIC_AT + index * 16 + 8, BigInt(value), true)
  })
  headers.push({ kind: 2, offset: DYNAMIC_AT, vaddr: 0, size: dynamic.length * 16 })

  headers.forEach((header, index) => {
    const at = HEADER + index * PHENT
    view.setUint32(at, header.kind, true)
    view.setBigUint64(at + 8, BigInt(header.offset), true)
    view.setBigUint64(at + 16, BigInt(header.vaddr), true)
    view.setBigUint64(at + 32, BigInt(header.size), true)
  })
  view.setUint16(56, headers.length, true)
  return bytes
}

describe("readElf", () => {
  test("refuses bytes that are not an ELF file at all", () => {
    expect(() => readElf(new TextEncoder().encode("#!/usr/bin/env node\n".padEnd(128, " ")))).toThrow("not an ELF file")
    expect(() => readElf(new Uint8Array([0x7f, 0x45, 0x4c, 0x46]))).toThrow("too short")
  })

  test("reads the ABI, the interpreter and what the file will dlopen", () => {
    const elf = readElf(
      build({
        type: ET_DYN,
        entry: 0x8000,
        interpreter: "/system/bin/linker64",
        needed: ["libc.so", "libc++_shared.so", "libicuuc.so.76"],
      }),
    )
    expect(elf.abi).toBe("arm64-v8a")
    expect(elf.bits).toBe(64)
    expect(elf.interpreter).toBe("/system/bin/linker64")
    expect(elf.needed).toEqual(["libc.so", "libc++_shared.so", "libicuuc.so.76"])
    expect(isExecutable(elf)).toBe(true)
  })

  test("a JNI shared library is not something ProcessBuilder can start", () => {
    // What nodejs-mobile ships: ET_DYN like every executable, but no entry point, no interpreter and
    // not marked position-independent. Exec'ing it is "Exec format error" on the device.
    const elf = readElf(build({ type: ET_DYN, needed: ["liblog.so"] }))
    expect(isExecutable(elf)).toBe(false)
    expect(elf.needed).toEqual(["liblog.so"])
  })

  test("a static PIE has no interpreter to name and is still a program", () => {
    expect(isExecutable(readElf(build({ type: ET_DYN, entry: 0x1000, pie: true })))).toBe(true)
  })

  test("ET_EXEC is a program", () => {
    expect(isExecutable(readElf(build({ type: ET_EXEC, entry: 0x1000 })))).toBe(true)
  })

  test("names the jniLibs directory for each Android ABI, and nothing for the rest", () => {
    const abi = (machine: number) => readElf(build({ type: ET_DYN, entry: 1, machine })).abi
    expect(abi(183)).toBe("arm64-v8a")
    expect(abi(62)).toBe("x86_64")
    expect(abi(3)).toBe("x86")
    // A desktop arm64 Mach-O never reaches here, but an aarch64 build of the wrong kind does, and so
    // does a RISC-V one: no Android ABI, so nothing to stage it as.
    expect(abi(243)).toBeUndefined()
  })

  test("refuses a big-endian file rather than reading every offset backwards", () => {
    const bytes = build({ type: ET_DYN, entry: 1 })
    bytes[5] = 2
    expect(() => readElf(bytes)).toThrow("big-endian")
  })
})
