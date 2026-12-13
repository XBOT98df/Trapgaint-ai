import { isUtf8 } from "node:buffer"
import { constants } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { createContext, Script } from "node:vm"
import { Effect, Stream } from "effect"
import ignore from "ignore"
import { Minimatch } from "minimatch"
import { Entry, Match, type Submatch } from "@trapgaint-ai/schema/filesystem"
import { Ripgrep } from "../ripgrep"
import { RelativePath } from "../schema"

const MAX_ENTRIES = 20_000
const MAX_FILES = 5_000
const MAX_FILE = 1024 * 1024
const MAX_BYTES = 32 * MAX_FILE
const MAX_RESULTS = 2_000
const MAX_OUTPUT = 4 * MAX_FILE
const PRIVATE =
  /^(?:\.git|\.hg|\.svn|\.ssh|\.gnupg|\.aws|\.runtime-bin|node_modules|\.npmrc|\.netrc|\.pypirc|id_rsa|id_ed25519|.*\.env(?:\..*)?|.*\.(?:pem|key|p12|pfx|jks|keystore))$/i
const extensions: Record<string, string[]> = {
  ts: ["ts", "tsx", "cts", "mts"],
  js: ["js", "jsx", "cjs", "mjs"],
  py: ["py", "pyi", "pyw"],
  rust: ["rs"],
  kotlin: ["kt", "kts"],
  ruby: ["rb"],
  sh: ["sh", "bash", "zsh"],
  cpp: ["cpp", "cc", "cxx", "h", "hpp"],
  c: ["c", "h"],
  yaml: ["yaml", "yml"],
  md: ["md", "markdown"],
}
const list = (value?: string | readonly string[]) => (typeof value === "string" ? [value] : (value ?? []))
function failure(cause: unknown) {
  // Node's timeout error comes from another VM context and fails instanceof Error.
  const message =
    cause && typeof cause === "object" && "message" in cause ? String(cause.message) : "Mobile search failed"
  return new Ripgrep.Error({ message, cause })
}

export const mobileSearch: Ripgrep.Interface = {
  find: discover,
  glob: discover,
  grep: (input) => search(input, "content").pipe(Effect.map((files) => files.flatMap((file) => file.rows))),
  grepFiles: (input) => search(input, "files").pipe(Effect.map((files) => files.map((file) => file.entry))),
  grepCount: (input) =>
    search(input, "count").pipe(Effect.map((files) => files.map(({ entry, count }) => ({ entry, count })))),
}

function discover(input: Ripgrep.FindInput) {
  return Effect.suspend(() =>
    Stream.fromAsyncIterable(walk(input, [input.pattern], input.hidden ?? input.pattern !== "*"), failure).pipe(
      Stream.take(Math.min(input.limit, MAX_FILES)),
      Stream.tap(input.onEntry ?? (() => Effect.void)),
      Stream.runCollect,
    ),
  )
}

// Run a constant callback under V8's interrupt timer. Patterns and filenames are always data.
// A deadline between files alone cannot interrupt a single backtracking expression.
const call = new Script("run()")
function timer() {
  const context = createContext({})
  return <T>(run: () => T): T => {
    context.run = run
    return call.runInContext(context, { timeout: 150 })
  }
}

type Rule = { prefix: string; matcher: ignore.Ignore }

async function* walk(input: Ripgrep.GlobInput, patterns: readonly string[], hidden: boolean, file?: string) {
  input.signal?.throwIfAborted()
  const root = await fs.realpath(input.cwd)
  const state = process.env.TRAPGAINT_STATE_HOME
  const privateState = state
    ? ["nodejs", ".local", ".config", ".cache", "trapgaint"].map((part) => path.resolve(state, part))
    : []
  if (root.split(path.sep).some((part) => PRIVATE.test(part))) return
  if (file !== undefined && (!file || path.basename(file) !== file || file === "." || file === "..")) return
  const deadline = performance.now() + 10_000
  const timed = timer()
  if (patterns.length > 32 || patterns.some((pattern) => pattern.length > 512))
    throw new Error("Narrow the file patterns")
  const filters = timed(() =>
    patterns.map((pattern) => ({
      exclude: pattern.startsWith("!"),
      glob: new Minimatch(pattern.replace(/^!?\/?/, ""), {
        dot: true,
        matchBase: true,
        nonegate: true,
        nocomment: true,
        noext: true,
        braceExpandMax: 128,
        maxGlobstarRecursion: 4,
      }),
    })),
  )
  const all = filters.every((filter) => filter.exclude)
  let visited = 0
  let ruleBytes = 0
  async function* visit(prefix: string, parents: Rule[], depth: number): AsyncGenerator<Entry> {
    const dir = path.resolve(root, prefix)
    if (depth > 32 || privateState.some((item) => dir === item || dir.startsWith(item + path.sep))) return
    if ((await fs.realpath(dir).catch(() => undefined)) !== dir) return
    const chain = parents.slice()
    for (const name of [".gitignore", ".ignore", ".rgignore"]) {
      const text = await read(path.join(dir, name), 64 * 1024, true)
      if (!text) continue
      ruleBytes += text.length
      if (ruleBytes > MAX_FILE) throw new Error("Too many ignore rules. Narrow the search path.")
      chain.push({ prefix, matcher: timed(() => ignore({ ignorecase: false }).add(text.toString("utf8"))) })
    }
    const handle = await fs.opendir(dir).catch(() => undefined)
    if (!handle) return
    for await (const item of handle) {
      input.signal?.throwIfAborted()
      if (++visited > MAX_ENTRIES || performance.now() > deadline)
        throw new Error("Mobile search limit reached. Narrow the search path.")
      if ((!item.isFile() && !item.isDirectory()) || PRIVATE.test(item.name)) continue
      if ((!hidden && item.name.startsWith(".")) || (file !== undefined && item.name !== file)) continue
      const relative = prefix + item.name + (item.isDirectory() ? "/" : "")
      const accept = timed(() => {
        let ignored = false
        for (const rule of chain) {
          const test = rule.matcher.test(relative.slice(rule.prefix.length))
          if (test.ignored || test.unignored) ignored = test.ignored
        }
        if (ignored) return false
        if (item.isDirectory()) return true
        return filters.reduce((matched, filter) => (filter.glob.match(relative) ? !filter.exclude : matched), all)
      })
      if (!accept) continue
      if (item.isDirectory()) {
        if (file === undefined) yield* visit(relative, chain, depth + 1)
        continue
      }
      yield Entry.make({ path: RelativePath.make(relative), type: "file" })
    }
  }
  yield* visit("", [], 0)
}

// Never follow the final path component. A fixed-size read also bounds files growing after stat.
async function read(filename: string, max: number, rule = false) {
  const handle = await fs
    .open(filename, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    .catch((error: NodeJS.ErrnoException) => {
      if (rule && error.code !== "ENOENT" && error.code !== "ELOOP") throw error
    })
  if (!handle) return
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > max) {
      if (rule) throw new Error("Cannot read oversized or invalid ignore file")
      return
    }
    const data = Buffer.alloc(stat.size)
    const { bytesRead } = await handle.read(data, 0, stat.size, 0)
    if (bytesRead !== stat.size || (rule && (data.includes(0) || !isUtf8(data)))) {
      if (rule) throw new Error("Cannot read invalid ignore file")
      return
    }
    return data
  } finally {
    await handle.close()
  }
}

type Mode = "content" | "files" | "count"

function search(input: Ripgrep.GrepInput, mode: Mode) {
  return Effect.tryPromise({
    try: async (interrupted) => {
      const signal = input.signal ? AbortSignal.any([interrupted, input.signal]) : interrupted
      signal.throwIfAborted()
      const root = await fs.realpath(input.cwd)
      const timed = timer()
      const regex = timed(() => {
        if (input.pattern.length > 1024) throw new SyntaxError("Narrow the search pattern")
        return new RegExp(input.pattern, "gu" + (input.caseInsensitive ? "i" : "") + (input.multiline ? "s" : ""))
      })
      const types = list(input.type).flatMap((type) => (Object.hasOwn(extensions, type) ? extensions[type] : [type]))
      const limit = Math.min(input.limit, MAX_RESULTS)
      const results: (Ripgrep.CountRow & { rows: Match[] })[] = []
      let remaining = limit
      let bytes = 0
      let output = 0
      let scanned = 0
      for await (const entry of walk({ ...input, cwd: root, signal }, list(input.include), true, input.file)) {
        if (remaining <= 0) break
        if (types.length && !types.includes(path.extname(entry.path).slice(1))) continue
        if (++scanned > MAX_FILES) throw new Error("Too many files. Narrow the search path.")
        const file = path.join(root, entry.path)
        if ((await fs.realpath(file).catch(() => undefined)) !== file) continue
        const data = await read(file, MAX_FILE)
        if (!data?.length) continue
        bytes += data.length
        if (bytes > MAX_BYTES) throw new Error("Mobile search byte limit reached. Narrow the search path.")
        if (data.includes(0) || !isUtf8(data)) continue
        signal.throwIfAborted()
        const result = timed(() => scan(data.toString("utf8"), entry, regex, input, mode, remaining))
        if (!result.count) continue
        output += result.size
        if (output > MAX_OUTPUT) throw new Error("Too much matching text. Narrow the search pattern.")
        results.push({ entry, count: result.count, rows: result.rows })
        remaining -= mode === "content" ? result.rows.length : 1
        if (remaining <= 0) break
      }
      return results
    },
    catch: (cause) =>
      cause instanceof SyntaxError
        ? new Ripgrep.InvalidPatternError({ pattern: input.pattern, message: cause.message })
        : failure(cause),
  })
}

/** Keep only the requested context window. Ripgrep offsets count UTF-8 bytes, not JS code units. */
function scan(text: string, entry: Entry, regex: RegExp, input: Ripgrep.GrepInput, mode: Mode, limit: number) {
  const rows: Match[] = []
  const prior: Match[] = []
  const before = Math.min(input.before ?? 0, limit)
  const multi = input.multiline ? text.matchAll(regex) : undefined
  let next = multi?.next().value
  let line = 1
  let offset = 0
  let count = 0
  let trailing = 0
  let size = 0
  for (let start = 0; start < text.length && rows.length < limit; ) {
    const newline = text.indexOf("\n", start)
    let end = newline < 0 ? text.length : newline + 1
    const submatches: Submatch[] = []
    const add = (match: RegExpExecArray, index: number) => {
      if (submatches.length === 100 || (mode !== "content" && submatches.length > 0)) return
      const begin = Buffer.byteLength(text.slice(start, index))
      const value = match[0]
      const preview = value.slice(0, 2000)
      submatches.push({ text: preview, start: begin, end: begin + Buffer.byteLength(value) })
      size += Buffer.byteLength(preview)
    }
    if (multi) {
      while (next && next.index < end) {
        add(next, next.index)
        const stop = next.index + next[0].length
        if (stop > end) {
          const last = text.indexOf("\n", stop - 1)
          end = last < 0 ? text.length : last + 1
        }
        next = multi.next().value
      }
    } else {
      const value = text.slice(start, newline < 0 ? end : newline)
      for (const match of value.matchAll(regex)) {
        add(match, start + match.index)
        if (mode !== "content" || submatches.length >= 100) break
      }
    }
    if (submatches.length) count++
    if (mode === "files" && count) break
    if (mode === "content") {
      const raw = text.slice(start, end)
      if (submatches.length || trailing || before) {
        const row = Match.make({
          entry,
          line,
          offset,
          text: raw.length > 2000 ? raw.slice(0, 2000) + "..." : raw,
          submatches,
        })
        if (submatches.length) {
          rows.push(...prior.slice(0, limit - rows.length))
          prior.length = 0
          trailing = input.after ?? 0
          if (rows.length < limit) rows.push(row)
        } else if (trailing) {
          trailing--
          rows.push(row)
        } else {
          prior.push(row)
          if (prior.length > before) prior.shift()
        }
      }
      offset += Buffer.byteLength(raw)
      line++
      if (newline !== -1 && end > newline + 1) {
        for (let i = newline + 1; i < end; i++) if (text[i] === "\n") line++
      }
    }
    start = end
  }
  return { count, rows, size: size + rows.reduce((sum, row) => sum + Buffer.byteLength(row.text), 0) }
}
