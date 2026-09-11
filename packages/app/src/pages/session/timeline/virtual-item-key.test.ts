import { expect, test } from "bun:test"
import { Virtualizer } from "@tanstack/solid-virtual"

/**
 * `getItemKey` is a by-reference dependency of the virtualiser's measurement memo, and the
 * Solid adapter re-applies the entire options object whenever any reactive option changes —
 * which a streaming transcript does on every token, and a scroll does whenever it flips
 * `followOnAppend`. So the identity of that one function decides whether an update costs
 * O(rows the reader can see) or O(rows in the whole transcript): losing the memo also clears
 * the `pendingMin` hint that lets a rebuild start at the first row which actually moved, so
 * the walk restarts from index 0 and re-derives every offset in the session.
 */
const ROWS = 400

const scenario = (mode: "fresh" | "stable") => {
  let rows = Array.from({ length: ROWS }, (_, index) => `row-${index}`)
  let keyReads = 0
  const read = (index: number) => {
    keyReads++
    return rows[index] ?? `removed:${index}`
  }
  // The identity this hands back is the whole experiment. "fresh" is what a getter that closes
  // over the current rows produces; "stable" reads the rows at call time instead.
  const stable = (index: number) => read(index)
  const options = {
    get count() {
      return rows.length
    },
    getScrollElement: () => null,
    estimateSize: () => 40,
    scrollToFn: () => {},
    onChange: () => {},
    get getItemKey() {
      return mode === "stable" ? stable : (index: number) => read(index)
    },
  }

  const virtualizer = new Virtualizer(options as never)
  // `getMeasurements` is the memo under test and is internal to the class; nothing public
  // reaches it without also driving a scroll element, which is not what this measures.
  const measurements = () => (virtualizer as unknown as { getMeasurements: () => unknown[] }).getMeasurements()
  return {
    // What the adapter's `createComputed` does on every reactive options change.
    reapply: () => virtualizer.setOptions({ ...options } as never),
    measure: () => measurements(),
    reads: () => keyReads,
    // A streaming row's text changing, which leaves the row count alone.
    edit: (index: number) => {
      rows = rows.with(index, `${rows[index]}!`)
    },
    append: () => {
      rows = [...rows, `row-${rows.length}`]
    },
  }
}

test("a fresh getItemKey identity re-derives every row in the transcript per update", () => {
  const view = scenario("fresh")
  view.measure()
  const settled = view.reads()

  for (let round = 0; round < 3; round++) {
    view.edit(ROWS - 1)
    view.reapply()
    view.measure()
  }

  // This is the cost the stable identity removes: three content updates, three full walks.
  expect(view.reads() - settled).toBe(ROWS * 3)
})

test("a stable getItemKey identity leaves the measurements memo intact", () => {
  const view = scenario("stable")
  view.measure()
  const settled = view.reads()

  for (let round = 0; round < 3; round++) {
    view.edit(ROWS - 1)
    view.reapply()
    view.measure()
  }

  expect(view.reads() - settled).toBe(0)
  // Still the same transcript, still measured: the memo was reused, not skipped.
  expect(view.measure()).toHaveLength(ROWS)
})

test("a stable identity still rebuilds when a row is appended", () => {
  const view = scenario("stable")
  view.measure()
  const settled = view.reads()

  // A new row is a real invalidation and must still be honoured, or it would never be given
  // an offset. Keeping the identity stable narrows what invalidates the memo; it does not
  // stop it from invalidating.
  view.append()
  view.reapply()
  expect(view.measure()).toHaveLength(ROWS + 1)
  expect(view.reads()).toBeGreaterThan(settled)
})
