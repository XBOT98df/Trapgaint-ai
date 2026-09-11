import { describe, expect } from "bun:test"
import path from "path"
import { LayerNode } from "@trapgaint-ai/core/effect/layer-node"
import { Cause, Effect, Exit } from "effect"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { NotebookEditTool } from "../../src/tool/notebook"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { Agent } from "../../src/agent/agent"
import { Truncate } from "@/tool/truncate"
import { SessionID, MessageID } from "../../src/session/schema"
import * as Tool from "../../src/tool/tool"
import { disposeAllInstances, TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { afterEach } from "bun:test"

const ctx = {
  sessionID: SessionID.make("ses_test-notebook"),
  messageID: MessageID.make("msg_test"),
  callID: "",
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
}

afterEach(async () => {
  await disposeAllInstances()
})

const it = testEffect(LayerNode.compile(LayerNode.group([FSUtil.node, EventV2Bridge.node, Truncate.node, Agent.node])))

const run = Effect.fn("NotebookToolTest.run")(function* (args: Tool.InferParameters<typeof NotebookEditTool>) {
  const info = yield* NotebookEditTool
  const tool = yield* info.init()
  return yield* tool.execute(args, ctx)
})

const fail = Effect.fn("NotebookToolTest.fail")(function* (args: Tool.InferParameters<typeof NotebookEditTool>) {
  const exit = yield* run(args).pipe(Effect.exit)
  if (Exit.isFailure(exit)) {
    const err = Cause.squash(exit.cause)
    return err instanceof Error ? err : new Error(String(err))
  }
  throw new Error("expected notebook_edit to fail")
})

const write = Effect.fn("NotebookToolTest.write")(function* (target: string, content: string) {
  const fs = yield* FSUtil.Service
  yield* fs.writeWithDirs(target, content)
})

const read = Effect.fn("NotebookToolTest.read")(function* (target: string) {
  const fs = yield* FSUtil.Service
  return yield* fs.readFileString(target)
})

type Cell = {
  cell_type: string
  id?: string
  source: string | string[]
  outputs?: unknown[]
  execution_count?: number | null
}

const load = Effect.fn("NotebookToolTest.load")(function* (target: string) {
  return JSON.parse(yield* read(target)) as { cells: Cell[]; nbformat: number; nbformat_minor: number }
})

/** Two cells in the array-of-lines form Jupyter itself writes, with a stale run recorded. */
function sample(options?: { minor?: number }) {
  return {
    cells: [
      {
        cell_type: "code",
        id: "aaa",
        metadata: {},
        execution_count: 3,
        outputs: [{ output_type: "stream", name: "stdout", text: ["old\n"] }],
        source: ["print('old')\n"],
      },
      {
        cell_type: "markdown",
        id: "bbb",
        metadata: {},
        source: ["# Title\n"],
      },
    ],
    metadata: { language_info: { name: "python" } },
    nbformat: 4,
    nbformat_minor: options?.minor ?? 5,
  }
}

const seed = Effect.fn("NotebookToolTest.seed")(function* (options?: { minor?: number }) {
  const test = yield* TestInstance
  const target = path.join(test.directory, "analysis.ipynb")
  yield* write(target, JSON.stringify(sample(options), null, 1) + "\n")
  return target
})

describe("tool.notebook_edit", () => {
  it.instance("replaces a cell by id and drops the stale run", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      const result = yield* run({ filePath: target, cellID: "aaa", newSource: "print('new')\n" })

      const notebook = yield* load(target)
      expect(notebook.cells[0]!.source).toEqual(["print('new')\n"])
      expect(notebook.cells[0]!.outputs).toEqual([])
      expect(notebook.cells[0]!.execution_count).toBeNull()
      expect(notebook.cells).toHaveLength(2)

      expect(result.metadata.editMode).toBe("replace")
      expect(result.metadata.cellID).toBe("aaa")
      expect(result.metadata.cellType).toBe("code")
      expect(result.metadata.language).toBe("python")
      expect(result.metadata.diff).toContain("print('new')")
      expect(result.output).toContain("index\tid\ttype\tfirst line")
      expect(result.output).toContain("aaa")
    }),
  )

  it.instance("inserts after the named cell and gives it an id", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      const result = yield* run({
        filePath: target,
        cellID: "aaa",
        editMode: "insert",
        cellType: "markdown",
        newSource: "## notes",
      })

      const notebook = yield* load(target)
      expect(notebook.cells).toHaveLength(3)
      expect(notebook.cells[1]!.cell_type).toBe("markdown")
      expect(notebook.cells[1]!.source).toEqual(["## notes"])
      expect(notebook.cells[1]!.id).toBeTypeOf("string")
      expect(notebook.cells[1]).not.toHaveProperty("outputs")
      expect(notebook.cells[1]).not.toHaveProperty("execution_count")
      expect(result.metadata.cellIndex).toBe(1)
      expect(result.metadata.cells).toBe(3)
    }),
  )

  it.instance("inserts at the top when no cell is named", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      yield* run({ filePath: target, editMode: "insert", cellType: "code", newSource: "import pandas\n" })

      const notebook = yield* load(target)
      expect(notebook.cells[0]!.source).toEqual(["import pandas\n"])
      expect(notebook.cells[0]!.execution_count).toBeNull()
      expect(notebook.cells[1]!.id).toBe("aaa")
    }),
  )

  it.instance("omits ids on notebooks too old to have them", () =>
    Effect.gen(function* () {
      const target = yield* seed({ minor: 4 })
      yield* run({ filePath: target, cellID: "aaa", editMode: "insert", cellType: "code", newSource: "x = 1\n" })

      const notebook = yield* load(target)
      expect(notebook.cells[1]).not.toHaveProperty("id")
    }),
  )

  it.instance("deletes a cell", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      const result = yield* run({ filePath: target, cellID: "bbb", editMode: "delete" })

      const notebook = yield* load(target)
      expect(notebook.cells).toHaveLength(1)
      expect(notebook.cells[0]!.id).toBe("aaa")
      expect(result.output).toContain("Deleted")
      expect(result.metadata.cellIndex).toBeUndefined()
    }),
  )

  it.instance("addresses cells by position", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      yield* run({ filePath: target, cellID: "cell-1", newSource: "# Renamed\n" })
      yield* run({ filePath: target, cellID: "0", newSource: "print(0)\n" })

      const notebook = yield* load(target)
      expect(notebook.cells[0]!.source).toEqual(["print(0)\n"])
      expect(notebook.cells[1]!.source).toEqual(["# Renamed\n"])
    }),
  )

  it.instance("converts a code cell to markdown", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      yield* run({ filePath: target, cellID: "aaa", cellType: "markdown", newSource: "# heading\n" })

      const notebook = yield* load(target)
      expect(notebook.cells[0]!.cell_type).toBe("markdown")
      expect(notebook.cells[0]).not.toHaveProperty("outputs")
      expect(notebook.cells[0]).not.toHaveProperty("execution_count")
    }),
  )
  it.instance("keeps the file's own formatting", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const target = path.join(test.directory, "compact.ipynb")
      const original = {
        cells: [
          { cell_type: "code", id: "one", metadata: {}, execution_count: null, outputs: [], source: "print(1)" },
          { cell_type: "code", id: "two", metadata: {}, execution_count: null, outputs: [], source: "print(2)" },
        ],
        metadata: {},
        nbformat: 4,
        nbformat_minor: 5,
      }
      // Four-space indent, no trailing newline, sources as plain strings.
      yield* write(target, JSON.stringify(original, null, 4))

      yield* run({ filePath: target, cellID: "two", newSource: "print(22)" })

      const raw = yield* read(target)
      expect(raw.endsWith("\n")).toBe(false)
      expect(raw).toContain('\n    "cells"')
      const notebook = JSON.parse(raw) as { cells: Cell[] }
      expect(notebook.cells[1]!.source).toBe("print(22)")
      expect(typeof notebook.cells[0]!.source).toBe("string")
    }),
  )

  it.instance("splits multi-line sources back into nbformat lines", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      yield* run({ filePath: target, cellID: "aaa", newSource: "a = 1\nb = 2\n" })

      const notebook = yield* load(target)
      expect(notebook.cells[0]!.source).toEqual(["a = 1\n", "b = 2\n"])
    }),
  )

  it.instance("requires a cell id for replace and shows what is available", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      const err = yield* fail({ filePath: target, newSource: "nope" })

      expect(err.message).toContain("cellID is required")
      expect(err.message).toContain("index\tid\ttype\tfirst line")
      expect(err.message).toContain("bbb")
    }),
  )

  it.instance("reports an unknown cell id and an out-of-range position", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      expect((yield* fail({ filePath: target, cellID: "zzz", newSource: "nope" })).message).toContain(
        'No cell with id "zzz"',
      )
      expect((yield* fail({ filePath: target, cellID: "9", newSource: "nope" })).message).toContain(
        "Cell index 9 is out of range",
      )
    }),
  )

  it.instance("requires newSource for replace and cellType for insert", () =>
    Effect.gen(function* () {
      const target = yield* seed()
      expect((yield* fail({ filePath: target, cellID: "aaa" })).message).toContain("newSource is required")
      expect((yield* fail({ filePath: target, cellID: "aaa", editMode: "insert", newSource: "x" })).message).toContain(
        "cellType is required",
      )
    }),
  )

  it.instance("refuses anything that is not a notebook", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const plain = path.join(test.directory, "notes.txt")
      yield* write(plain, "hello")
      expect((yield* fail({ filePath: plain, cellID: "0", newSource: "x" })).message).toContain(
        "is not a Jupyter notebook",
      )

      const broken = path.join(test.directory, "broken.ipynb")
      yield* write(broken, "{ not json")
      expect((yield* fail({ filePath: broken, cellID: "0", newSource: "x" })).message).toContain("is not valid JSON")

      const shallow = path.join(test.directory, "shallow.ipynb")
      yield* write(shallow, JSON.stringify({ metadata: {} }))
      expect((yield* fail({ filePath: shallow, cellID: "0", newSource: "x" })).message).toContain(
        'has no "cells" array',
      )

      const missing = path.join(test.directory, "gone.ipynb")
      expect((yield* fail({ filePath: missing, cellID: "0", newSource: "x" })).message).toContain("not found")
    }),
  )
})
