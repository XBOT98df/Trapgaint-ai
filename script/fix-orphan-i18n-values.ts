#!/usr/bin/env bun
/**
 * Repairs dictionary files where a key was removed but its value lived on the
 * following line, leaving a bare string literal with no key in front of it.
 *
 * A continuation line is legitimate only when the previous non-empty line ends
 * with `:` (the key). Anything else that is a bare string literal is an orphan.
 *
 * Usage: bun run script/fix-orphan-i18n-values.ts [--apply] <files...>
 */
const args = process.argv.slice(2)
const apply = args.includes("--apply")
const files = args.filter((a) => a !== "--apply")

if (files.length === 0) {
  console.error("usage: fix-orphan-i18n-values.ts [--apply] <files...>")
  process.exit(1)
}

const bareString = /^\s*"(?:[^"\\]|\\.)*",?\s*$/
let total = 0

for (const file of files) {
  const lines = (await Bun.file(file).text()).split("\n")
  const keep: string[] = []
  const orphans: Array<{ line: number; text: string }> = []
  let prevMeaningful = ""

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (bareString.test(line) && !prevMeaningful.endsWith(":")) {
      orphans.push({ line: i + 1, text: line.trim().slice(0, 80) })
      continue
    }
    if (line.trim() !== "") prevMeaningful = line.trimEnd()
    keep.push(line)
  }

  if (orphans.length === 0) continue
  total += orphans.length
  for (const o of orphans) console.log(`${file}:${o.line}  ${o.text}`)
  if (apply) await Bun.write(file, keep.join("\n"))
}

console.log(`${apply ? "removed" : "found"} ${total} orphaned value line(s)`)
