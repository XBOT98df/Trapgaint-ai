#!/usr/bin/env bun
/**
 * Removes whole entries from a flat i18n dictionary file, including any
 * continuation lines of a multi-line value. Used to retire keys that no
 * component renders anymore.
 *
 * Usage: bun run script/strip-i18n-keys.ts <key-regex> <file>...
 */
const [pattern, ...files] = process.argv.slice(2)
if (!pattern || files.length === 0) {
  console.error("usage: strip-i18n-keys.ts <key-regex> <file>...")
  process.exit(1)
}

const keyStart = new RegExp(`^\\s*"(${pattern})"\\s*:`)
// A continuation line of a multi-line value is a bare literal, so resuming on
// any line that opens with `"` would leave the value behind as an orphan. Only
// a line that opens a *keyed* entry (or closes the object) ends the skip.
const anyEntryStart = /^\s*(?:"(?:[^"\\]|\\.)*"\s*:|\}|\.\.\.|\/\/|\/\*)/

for (const file of files) {
  const lines = (await Bun.file(file).text()).split("\n")
  const kept: string[] = []
  let removed = 0
  let skipping = false
  for (const line of lines) {
    if (skipping && anyEntryStart.test(line)) skipping = false
    if (keyStart.test(line)) {
      skipping = true
      removed++
      continue
    }
    if (skipping) continue
    kept.push(line)
  }
  if (removed === 0) continue
  await Bun.write(file, kept.join("\n"))
  console.log(`${file}: removed ${removed} entr${removed === 1 ? "y" : "ies"}`)
}
