import path from "path"
import { Effect, Schema } from "effect"
import { createTwoFilesPatch, diffLines } from "diff"
import { FileSystem } from "@trapgaint-ai/core/filesystem"
import { Watcher } from "@trapgaint-ai/core/filesystem/watcher"
import { FSUtil } from "@trapgaint-ai/core/fs-util"
import { EventV2Bridge } from "@/event-v2-bridge"
import { InstanceState } from "@/effect/instance-state"
import type { Snapshot } from "@/snapshot"
import DESCRIPTION from "./notebook.txt"
import { assertExternalDirectoryEffect } from "./external-directory"
import { trimDiff } from "./edit"
import * as Tool from "./tool"

export const Parameters = Schema.Struct({
  filePath: Schema.String.annotate({
    description: "The absolute path to the Jupyter notebook (.ipynb) to modify",
  }),
  cellID: Schema.optional(Schema.String).annotate({
    description:
      "Which cell to act on: its `id` field, or a positional form (`cell-3` or `3` for the fourth cell). With editMode=insert the new cell lands after this one; omit it to insert at the top.",
  }),
  newSource: Schema.optional(Schema.String).annotate({
    description: "The new source for the cell. Required for replace and insert, ignored for delete.",
  }),
  cellType: Schema.optional(Schema.Literals(["code", "markdown"])).annotate({
    description:
      "The type of the cell. Required for insert. For replace it defaults to the cell's current type, so pass it only to convert a cell.",
  }),
  editMode: Schema.optional(Schema.Literals(["replace", "insert", "delete"])).annotate({
    description: "What to do with the cell. Defaults to replace.",
  }),
})

type Metadata = {
  filepath: string
  diff: string
  filediff?: Snapshot.FileDiff
  editMode: "replace" | "insert" | "delete"
  cellID?: string
  cellType?: string
  cellIndex?: number
  cells?: number
  language?: string
}

type Cell = {
  cell_type: string
  id?: string
  source: string | string[]
  metadata?: Record<string, unknown>
  execution_count?: number | null
  outputs?: unknown[]
}

type Notebook = {
  cells: Cell[]
  metadata?: { language_info?: { name?: string } }
  nbformat?: number
  nbformat_minor?: number
}

const SUMMARY_ROWS = 20
const SUMMARY_WIDTH = 72

function isNotebook(value: unknown): value is Notebook {
  if (!value || typeof value !== "object") return false
  return Array.isArray((value as { cells?: unknown }).cells)
}

function sourceText(source: Cell["source"]) {
  return Array.isArray(source) ? source.join("") : (source ?? "")
}

/** nbformat stores source as one line per array entry, newline included. */
function sourceLines(text: string) {
  const parts = text.split("\n")
  return parts.map((line, index) => (index === parts.length - 1 ? line : line + "\n")).filter((line) => line !== "")
}

/**
 * Notebooks written by Jupyter use the array form, but plenty of generated ones
 * use a single string. Following whatever the file already does keeps the diff
 * limited to the cell that actually changed.
 */
function prefersArray(cells: Cell[], target?: Cell) {
  if (target) return Array.isArray(target.source)
  let arrays = 0
  let strings = 0
  for (const cell of cells) {
    if (Array.isArray(cell.source)) arrays++
    else strings++
  }
  return arrays >= strings
}

/** Jupyter writes `.ipynb` with a single-space indent; respect whatever is there. */
function detectIndent(raw: string) {
  const match = raw.match(/^\{\r?\n([ \t]+)/)
  if (!match) return 1
  if (match[1].includes("\t")) return "\t"
  return Math.min(match[1].length, 8)
}

function parsePosition(raw: string) {
  const match = raw.match(/^(?:cell-)?(\d+)$/i)
  if (!match) return
  return Number(match[1])
}

function generateID() {
  return Math.random().toString(36).slice(2, 10)
}

function supportsIDs(notebook: Notebook) {
  const major = notebook.nbformat ?? 4
  const minor = notebook.nbformat_minor ?? 0
  return major > 4 || (major === 4 && minor >= 5)
}

function label(cell: Cell, index: number) {
  const first = sourceText(cell.source).split("\n")[0]?.trim() ?? ""
  const head = first.length > SUMMARY_WIDTH ? first.slice(0, SUMMARY_WIDTH - 1) + "…" : first
  return `${index}\t${cell.id ?? `cell-${index}`}\t${cell.cell_type}\t${head}`
}

/** Cheap orientation so the model can address the next cell without re-reading. */
function summary(cells: Cell[]) {
  if (cells.length === 0) return "The notebook has no cells."
  const rows = cells.slice(0, SUMMARY_ROWS).map(label)
  const lines = ["index\tid\ttype\tfirst line", ...rows]
  if (cells.length > SUMMARY_ROWS) lines.push(`… ${cells.length - SUMMARY_ROWS} more cells`)
  return lines.join("\n")
}

function countDiff(before: string, after: string) {
  let additions = 0
  let deletions = 0
  for (const change of diffLines(before, after)) {
    if (change.added) additions += change.count || 0
    if (change.removed) deletions += change.count || 0
  }
  return { additions, deletions }
}

export const NotebookEditTool = Tool.define<typeof Parameters, Metadata, FSUtil.Service | EventV2Bridge.Service>(
  "notebook_edit",
  Effect.gen(function* () {
    const afs = yield* FSUtil.Service
    const events = yield* EventV2Bridge.Service

    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          if (!params.filePath) throw new Error("filePath is required")

          const instance = yield* InstanceState.context
          const filePath = path.isAbsolute(params.filePath)
            ? params.filePath
            : path.join(instance.directory, params.filePath)
          if (!filePath.toLowerCase().endsWith(".ipynb")) {
            throw new Error(
              `${filePath} is not a Jupyter notebook. notebook_edit only handles .ipynb files; use edit for everything else.`,
            )
          }
          yield* assertExternalDirectoryEffect(ctx, filePath)

          const mode = params.editMode ?? "replace"
          const raw = yield* afs.readFileStringSafe(filePath)
          if (raw === undefined) throw new Error(`File ${filePath} not found`)

          let parsed: unknown
          try {
            parsed = JSON.parse(raw)
          } catch (cause) {
            throw new Error(
              `${filePath} is not valid JSON, so it cannot be edited as a notebook: ${cause instanceof Error ? cause.message : String(cause)}`,
            )
          }
          if (!isNotebook(parsed)) {
            throw new Error(`${filePath} parsed as JSON but has no "cells" array, so it is not a notebook.`)
          }
          const notebook = parsed
          const cells = notebook.cells

          let index: number
          if (params.cellID === undefined) {
            if (mode !== "insert") {
              throw new Error(`cellID is required for editMode=${mode}.\n\n${summary(cells)}`)
            }
            index = 0
          } else {
            const byID = cells.findIndex((cell) => cell.id === params.cellID)
            if (byID !== -1) index = byID
            else {
              const position = parsePosition(params.cellID)
              if (position === undefined) {
                throw new Error(`No cell with id "${params.cellID}" in this notebook.\n\n${summary(cells)}`)
              }
              if (position >= cells.length) {
                throw new Error(
                  `Cell index ${position} is out of range: the notebook has ${cells.length} cell${cells.length === 1 ? "" : "s"}.\n\n${summary(cells)}`,
                )
              }
              index = position
            }
            if (mode === "insert") index += 1
          }

          if (mode !== "delete" && params.newSource === undefined) {
            throw new Error(`newSource is required for editMode=${mode}.`)
          }
          if (mode === "insert" && !params.cellType) {
            throw new Error("cellType is required when inserting a cell: pass either \"code\" or \"markdown\".")
          }
          const newSource = params.newSource ?? ""

          const target = mode === "insert" ? undefined : cells[index]
          const useArray = prefersArray(cells, target)
          const encode = (text: string) => (useArray ? sourceLines(text) : text)

          let cellID: string | undefined
          let cellType: string | undefined

          if (mode === "delete") {
            const removed = cells[index]!
            cellID = removed.id
            cellType = removed.cell_type
            cells.splice(index, 1)
          } else if (mode === "insert") {
            cellID = supportsIDs(notebook) ? generateID() : undefined
            cellType = params.cellType
            const inserted: Cell =
              params.cellType === "markdown"
                ? { cell_type: "markdown", ...(cellID ? { id: cellID } : {}), metadata: {}, source: encode(newSource) }
                : {
                    cell_type: "code",
                    ...(cellID ? { id: cellID } : {}),
                    metadata: {},
                    execution_count: null,
                    outputs: [],
                    source: encode(newSource),
                  }
            cells.splice(index, 0, inserted)
          } else {
            const cell = cells[index]!
            cell.source = encode(newSource)
            if (params.cellType) cell.cell_type = params.cellType
            if (cell.cell_type === "code") {
              // The stored run no longer describes this source.
              cell.outputs = []
              cell.execution_count = null
            } else {
              // nbformat forbids both on a markdown cell.
              delete cell.outputs
              delete cell.execution_count
            }
            cellID = cell.id
            cellType = cell.cell_type
          }

          const next = JSON.stringify(notebook, null, detectIndent(raw)) + (raw.endsWith("\n") ? "\n" : "")
          const relative = path.relative(instance.worktree, filePath)
          const diff = trimDiff(createTwoFilesPatch(filePath, filePath, raw, next))

          // Asks under `edit` on purpose: a notebook cell is file content, and a
          // ruleset that denies edits should not be sidestepped by the file
          // happening to be JSON.
          yield* ctx.ask({
            permission: "edit",
            patterns: [relative],
            always: ["*"],
            metadata: { filepath: filePath, diff },
          })

          yield* afs.writeWithDirs(filePath, next)
          yield* events.publish(FileSystem.Event.Edited, { file: filePath })
          yield* events.publish(Watcher.Event.Updated, { file: filePath, event: "change" })

          const counts = countDiff(raw, next)
          const filediff: Snapshot.FileDiff = {
            file: filePath,
            patch: diff,
            additions: counts.additions,
            deletions: counts.deletions,
          }

          const headline =
            mode === "delete"
              ? `Deleted ${cellType ?? "cell"} cell ${cellID ?? index} from ${relative}.`
              : mode === "insert"
                ? `Inserted a ${cellType} cell at index ${index}${cellID ? ` (id ${cellID})` : ""} in ${relative}.`
                : `Replaced the source of ${cellType ?? "cell"} cell ${cellID ?? index} in ${relative}.`

          return {
            title: relative,
            metadata: {
              filepath: filePath,
              diff,
              filediff,
              editMode: mode,
              cellID,
              cellType,
              cellIndex: mode === "delete" ? undefined : index,
              cells: cells.length,
              language: notebook.metadata?.language_info?.name,
            },
            output: [headline, "", summary(cells)].join("\n"),
          }
        }).pipe(Effect.orDie),
    }
  }),
)
