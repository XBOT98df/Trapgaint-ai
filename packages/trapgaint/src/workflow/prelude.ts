/**
 * The script API a workflow is written against, expressed in the confined language the
 * sandbox interpreter accepts, and prepended to the author's code.
 *
 * Two properties of the interpreter shape every line of it:
 *
 * 1. A user function runs to completion at its call site -- `async` on one is cosmetic, and
 *    it never yields a promise of its own. The only real concurrency primitive is an
 *    un-awaited host tool call. So `agent` is a plain arrow with an expression body that
 *    hands back the raw call, and `parallel`/`pipeline` fan out by collecting those calls
 *    before awaiting any of them. An `await` anywhere inside a thunk or a stage serialises
 *    that step -- which is why the tool description tells authors to return `agent(...)`
 *    rather than await it.
 * 2. The interpreter transpiles the whole program before parsing it, and TypeScript's printer
 *    re-emits this prelude over as many lines as it likes -- so its own length says nothing
 *    about where the author's code lands. The author's script is therefore made the body of
 *    one function declared on the first line, and the prelude follows it and calls it. That
 *    puts exactly one line above the author's line 1, whatever the printer does, so a
 *    diagnostic needs only `line - LINES` to point back at the author's own source. What is
 *    left over is the printer dropping blank lines, which can put a diagnostic a line or two
 *    above where it was written; the run directory keeps the script, so it stays findable.
 */

/** Names the prelude puts in scope, for the "everything you may use" diagnostics. */
export const API = "agent, parallel, pipeline, phase, log, args, budget, workflow"

/** Lines above the author's first line. Subtract from a reported line to get their line. */
export const LINES = 1

/** Largest `parallel`/`pipeline` batch. A bigger one is an authoring mistake, not a plan. */
export const MAX_ITEMS = 4096

const TOTAL = "__TOTAL__"
const ARGS = "__ARGS__"

const STATEMENTS: ReadonlyArray<string> = [
  `const __host = tools.workflow;`,
  `const __spawn = __host.agent;`,
  `const __note = __host.note;`,
  `const __nested = __host.nested;`,
  `const __usage = __host.usage;`,
  `const __limit = ${MAX_ITEMS};`,
  `const __batch = (list, api) => { if (!Array.isArray(list)) throw new Error(api + " expects an array as its first argument."); if (list.length > __limit) throw new Error(api + " accepts at most " + __limit + " items, got " + list.length + "."); return list; };`,
  `const agent = (prompt, opts) => __spawn({ prompt: prompt, options: opts === undefined || opts === null ? {} : opts });`,
  `const workflow = (ref, input) => __nested({ ref: ref, args: input === undefined ? null : input });`,
  `const log = (message) => { __note({ kind: "log", text: String(message) }); };`,
  `const phase = (title) => { __note({ kind: "phase", text: String(title) }); };`,
  `const parallel = async (thunks) => { const started = __batch(thunks, "parallel(thunks)").map((thunk) => typeof thunk === "function" ? thunk() : thunk); const settled = await Promise.allSettled(started); return settled.map((outcome) => outcome.status === "fulfilled" ? outcome.value : null); };`,
  `const pipeline = async (items, ...stages) => { let carried = __batch(items, "pipeline(items, ...stages)").map((item) => ({ live: true, value: item })); for (const stage of stages) { const previous = carried; const settled = await Promise.allSettled(previous.map((entry, index) => entry.live ? stage(entry.value, items[index], index) : null)); carried = settled.map((outcome, index) => previous[index].live === false ? previous[index] : outcome.status === "fulfilled" ? { live: true, value: outcome.value } : { live: false, value: null }); } return carried.map((entry) => entry.live ? entry.value : null); };`,
  `const budget = { total: ${TOTAL}, spent: () => __usage({ field: "spent" }), remaining: () => __usage({ field: "remaining" }) };`,
  `const args = ${ARGS};`,
]

export type Options = {
  /** The author's script, with `meta` already read and `export` keywords blanked. */
  readonly code: string
  /** Value handed to the script as `args`. Absent means the script sees `undefined`. */
  readonly args?: unknown
  /** Token ceiling for the run, or undefined for none -- the script reads it as `null`. */
  readonly budget?: number
}

/**
 * `args` reaches the script as a JSON string it parses at runtime, never as syntax, so no
 * value inside it can be read as code. U+2028 and U+2029 are escaped on top of what
 * `JSON.stringify` does: they are line terminators to a JavaScript parser but ordinary
 * characters to a JSON one, and a raw one would break the single-line prelude.
 */
function inlined(value: unknown) {
  const json = JSON.stringify(value)
  if (json === undefined) return "undefined"
  const quoted = JSON.stringify(json).replaceAll("\u2028", "\\u2028").replaceAll("\u2029", "\\u2029")
  return `JSON.parse(${quoted})`
}

/**
 * The whole program: the author's script as one function body opening on line 1, then the
 * prelude that its bindings resolve against, then the call. Written in that order so the
 * prelude's own emitted length cannot shift the author's line numbers.
 */
export function build(options: Options): string {
  const total =
    options.budget !== undefined && Number.isFinite(options.budget) && options.budget > 0
      ? String(Math.trunc(options.budget))
      : "null"
  const head = STATEMENTS.map((statement) =>
    statement.replaceAll(TOTAL, () => total).replaceAll(ARGS, () => inlined(options.args)),
  ).join(" ")
  return `const __author = async () => {\n${options.code}\n};\n${head} return await __author();`
}

export * as Prelude from "./prelude"
