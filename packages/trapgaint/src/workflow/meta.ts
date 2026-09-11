import { canHaveModifiers, createSourceFile, getModifiers, ScriptTarget, SyntaxKind } from "typescript"
import type { Expression, Node, SourceFile, Statement } from "typescript"

/** A JSON value read out of a pure-literal `meta` block. */
export type Literal = string | number | boolean | null | ReadonlyArray<Literal> | { readonly [key: string]: Literal }

export type Phase = { readonly title: string; readonly detail?: string; readonly model?: string }

/**
 * The `export const meta = {...}` block every workflow script opens with. It is read
 * statically, before a line of the script runs, because it is what the user is shown
 * when the run asks for permission -- a value computed by the script itself could
 * describe one workflow in the prompt and run another.
 */
export type Meta = {
  readonly name: string
  readonly description: string
  readonly whenToUse?: string
  readonly phases?: ReadonlyArray<Phase>
}

export type Result =
  | { readonly ok: true; readonly meta: Meta; readonly code: string }
  | { readonly ok: false; readonly message: string }

const SCRIPT_API = "agent, parallel, pipeline, phase, log, args, budget, workflow"

/** Blanks a span while preserving line breaks, so reported line numbers still line up. */
function blank(source: string, start: number, end: number) {
  const replaced = source
    .slice(start, end)
    .replaceAll(/[^\n\r]/g, " ")
  return source.slice(0, start) + replaced + source.slice(end)
}

function isExported(node: Statement) {
  if (!canHaveModifiers(node)) return false
  return getModifiers(node)?.some((modifier) => modifier.kind === SyntaxKind.ExportKeyword) === true
}

function exportKeyword(node: Statement, file: SourceFile) {
  if (!canHaveModifiers(node)) return undefined
  return getModifiers(node)?.find((modifier) => modifier.kind === SyntaxKind.ExportKeyword)?.getStart(file)
}

/**
 * Reads one expression as data, or refuses. `meta` is required to be a pure literal for
 * the same reason it is read statically: the permission prompt has to name the workflow
 * the run will actually perform, so nothing here may call, reference, or compute.
 */
function literal(node: Expression): { ok: true; value: Literal } | { ok: false } {
  switch (node.kind) {
    case SyntaxKind.StringLiteral:
    case SyntaxKind.NoSubstitutionTemplateLiteral:
      return { ok: true, value: (node as unknown as { text: string }).text }
    case SyntaxKind.NumericLiteral: {
      const value = Number((node as unknown as { text: string }).text)
      return Number.isFinite(value) ? { ok: true, value } : { ok: false }
    }
    case SyntaxKind.TrueKeyword:
      return { ok: true, value: true }
    case SyntaxKind.FalseKeyword:
      return { ok: true, value: false }
    case SyntaxKind.NullKeyword:
      return { ok: true, value: null }
    case SyntaxKind.PrefixUnaryExpression: {
      const unary = node as unknown as { operator: SyntaxKind; operand: Expression }
      if (unary.operator !== SyntaxKind.MinusToken) return { ok: false }
      const inner = literal(unary.operand)
      return inner.ok && typeof inner.value === "number" ? { ok: true, value: -inner.value } : { ok: false }
    }
    case SyntaxKind.ArrayLiteralExpression: {
      const items: Literal[] = []
      for (const element of (node as unknown as { elements: ReadonlyArray<Expression> }).elements) {
        const value = literal(element)
        if (!value.ok) return { ok: false }
        items.push(value.value)
      }
      return { ok: true, value: items }
    }
    case SyntaxKind.ObjectLiteralExpression:
      return objectLiteral(node)
    default:
      return { ok: false }
  }
}

function objectLiteral(node: Node): { ok: true; value: Literal } | { ok: false } {
  const properties = (node as unknown as { properties: ReadonlyArray<Node> }).properties
  const result: Record<string, Literal> = {}
  for (const property of properties) {
    if (property.kind !== SyntaxKind.PropertyAssignment) return { ok: false }
    const assignment = property as unknown as { name: Node; initializer: Expression }
    const key =
      assignment.name.kind === SyntaxKind.Identifier ||
      assignment.name.kind === SyntaxKind.StringLiteral ||
      assignment.name.kind === SyntaxKind.NumericLiteral
        ? (assignment.name as unknown as { text: string }).text
        : undefined
    // A computed or spread key would make the block something to evaluate rather
    // than something to read, which is exactly what this refuses.
    if (key === undefined || key === "__proto__") return { ok: false }
    const value = literal(assignment.initializer)
    if (!value.ok) return { ok: false }
    result[key] = value.value
  }
  return { ok: true, value: result }
}

function asString(value: Literal | undefined) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function phases(value: Literal | undefined): { ok: true; value: Phase[] | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined }
  if (!Array.isArray(value)) return { ok: false }
  const result: Phase[] = []
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return { ok: false }
    const record = entry as { readonly [key: string]: Literal }
    const title = asString(record.title)
    if (!title) return { ok: false }
    const detail = asString(record.detail)
    const model = asString(record.model)
    result.push({ title, ...(detail ? { detail } : {}), ...(model ? { model } : {}) })
  }
  return { ok: true, value: result }
}

/** Declared name of the block, and the one identifier a workflow script must define. */
export const NAME = "meta"

const MISSING = [
  `Every workflow script must open with a pure-literal \`export const ${NAME} = { name, description }\` block`,
  "(`phases` and `whenToUse` are optional).",
  "It is read without running the script, so it cannot reference variables, call functions, spread, or interpolate.",
].join(" ")

/**
 * Reads the `meta` block and returns the script with its `export` keywords blanked out.
 * Blanked rather than deleted: the confined interpreter has no module system, and
 * padding the keyword with spaces keeps every later line and column exactly where the
 * author wrote it, so a diagnostic still points at the right place.
 */
export function parse(source: string): Result {
  const file = createSourceFile("workflow.ts", source, ScriptTarget.ESNext, true)
  const blanks: Array<{ start: number; end: number }> = []
  let found: Expression | undefined

  for (const statement of file.statements) {
    if (statement.kind === SyntaxKind.ImportDeclaration) {
      return {
        ok: false,
        message: `Workflow scripts cannot import anything. Everything a script may use is already in scope: ${SCRIPT_API}.`,
      }
    }
    if (statement.kind === SyntaxKind.ExportAssignment) {
      return { ok: false, message: `Workflow scripts have no default export. Use \`export const ${NAME} = {...}\`.` }
    }
    if (statement.kind === SyntaxKind.ExportDeclaration) {
      blanks.push({ start: statement.getStart(file), end: statement.end })
      continue
    }
    if (isExported(statement)) {
      const keyword = exportKeyword(statement, file)
      if (keyword !== undefined) blanks.push({ start: keyword, end: keyword + "export".length })
    }
    if (statement.kind !== SyntaxKind.VariableStatement) continue
    const declarations = (
      statement as unknown as {
        declarationList: { declarations: ReadonlyArray<{ name: Node; initializer?: Expression }> }
      }
    ).declarationList.declarations
    for (const declaration of declarations) {
      if (declaration.name.kind !== SyntaxKind.Identifier) continue
      if ((declaration.name as unknown as { text: string }).text !== NAME) continue
      if (declaration.initializer) found = declaration.initializer
    }
  }
  return finish(source, blanks, found)
}

function finish(source: string, blanks: Array<{ start: number; end: number }>, found: Expression | undefined): Result {
  if (!found) return { ok: false, message: MISSING }
  const value = literal(found)
  if (!value.ok || typeof value.value !== "object" || value.value === null || Array.isArray(value.value)) {
    return { ok: false, message: MISSING }
  }
  const record = value.value as { readonly [key: string]: Literal }
  const name = asString(record.name)
  const description = asString(record.description)
  if (!name || !description) {
    return { ok: false, message: `\`${NAME}\` needs a non-empty \`name\` and a one-line \`description\`. ${MISSING}` }
  }
  const declared = phases(record.phases)
  if (!declared.ok) {
    return { ok: false, message: `\`${NAME}.phases\` must be an array of \`{ title, detail?, model? }\` literals.` }
  }
  const whenToUse = asString(record.whenToUse)

  let code = source
  for (const span of blanks.toSorted((left, right) => right.start - left.start)) {
    code = blank(code, span.start, span.end)
  }
  return {
    ok: true,
    code,
    meta: {
      name,
      description,
      ...(whenToUse ? { whenToUse } : {}),
      ...(declared.value?.length ? { phases: declared.value } : {}),
    },
  }
}

export * as Meta from "./meta"
