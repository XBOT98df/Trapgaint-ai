/**
 * A 5-field cron parser, local time, no seconds and no `@daily` aliases. Small
 * on purpose: schedules the model writes are read back to the user, so the
 * grammar has to be the one everybody already knows and nothing more.
 */

const NAMES: { [key: string]: number } = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
}

const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
] as const

export type Expression = {
  source: string
  minute: Set<number>
  hour: Set<number>
  dayOfMonth: Set<number>
  month: Set<number>
  dayOfWeek: Set<number>
  /** Standard cron: when both day fields are restricted, either one matching is a match. */
  restrictedDayOfMonth: boolean
  restrictedDayOfWeek: boolean
}

export class ParseError extends Error {}

function value(token: string, field: (typeof FIELDS)[number]) {
  const text = token.trim()
  // `Number("")` is 0, so an empty endpoint used to pass the range check below as a
  // legitimate zero: "-1" splits into ["", "1"] and parsed as the range 0-1, which meant a
  // nonsense expression was accepted and then ran at a time nobody wrote.
  if (!text) throw new ParseError(`missing ${field.name} in "${token}"`)
  const named = NAMES[text.toLowerCase()]
  const parsed = named === undefined ? Number(text) : named
  if (!Number.isInteger(parsed)) throw new ParseError(`"${token}" is not a ${field.name}`)
  if (parsed < field.min || parsed > field.max) {
    throw new ParseError(`${field.name} must be ${field.min}-${field.max}, got ${parsed}`)
  }
  return parsed
}

function field(spec: string, index: number) {
  const meta = FIELDS[index]!
  const out = new Set<number>()
  for (const part of spec.split(",")) {
    const token = part.trim()
    if (!token) throw new ParseError(`empty ${meta.name} in "${spec}"`)
    const [range, step] = token.split("/") as [string, string | undefined]
    const by = step === undefined ? 1 : Number(step)
    if (!Number.isInteger(by) || by < 1) throw new ParseError(`step must be a positive integer, got "${step}"`)

    let start: number
    let end: number
    if (range === "*") {
      start = meta.min
      end = meta.max
    } else if (range.includes("-")) {
      const bounds = range.split("-")
      // Destructuring the first two used to drop the rest, so "1-2-3" quietly became 1-2.
      if (bounds.length !== 2) throw new ParseError(`"${range}" is not a ${meta.name} range`)
      const [from, to] = bounds as [string, string]
      start = value(from, meta)
      end = value(to, meta)
      if (end < start) throw new ParseError(`${meta.name} range ${range} runs backwards`)
    } else {
      start = value(range, meta)
      end = step === undefined ? start : meta.max
    }
    for (let i = start; i <= end; i += by) out.add(i)
  }
  if (out.size === 0) throw new ParseError(`nothing matches ${meta.name} "${spec}"`)
  return out
}

export function parse(source: string): Expression {
  const parts = source.trim().split(/\s+/)
  if (parts.length !== 5) {
    throw new ParseError(
      `a cron expression has 5 fields — minute hour day-of-month month day-of-week — but "${source.trim()}" has ${parts.length}`,
    )
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts as [string, string, string, string, string]
  const dow = field(dayOfWeek, 4)
  // Both 0 and 7 mean Sunday; normalize so matching only has to check one.
  if (dow.has(7)) dow.add(0)
  return {
    source: source.trim(),
    minute: field(minute, 0),
    hour: field(hour, 1),
    dayOfMonth: field(dayOfMonth, 2),
    month: field(month, 3),
    dayOfWeek: dow,
    restrictedDayOfMonth: dayOfMonth.trim() !== "*",
    restrictedDayOfWeek: dayOfWeek.trim() !== "*",
  }
}

/** The expression, or undefined when it does not parse. */
export function safeParse(source: string): Expression | undefined {
  try {
    return parse(source)
  } catch {
    return undefined
  }
}

/** Why an expression did not parse, phrased for whoever wrote it. */
export function explain(source: string) {
  try {
    parse(source)
    return `"${source.trim()}" is a valid cron expression.`
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

function matchesDay(expr: Expression, date: Date) {
  const dom = expr.dayOfMonth.has(date.getDate())
  const dow = expr.dayOfWeek.has(date.getDay())
  if (expr.restrictedDayOfMonth && expr.restrictedDayOfWeek) return dom || dow
  if (expr.restrictedDayOfMonth) return dom
  if (expr.restrictedDayOfWeek) return dow
  return true
}

export function matches(expr: Expression, date: Date) {
  return (
    expr.minute.has(date.getMinutes()) &&
    expr.hour.has(date.getHours()) &&
    expr.month.has(date.getMonth() + 1) &&
    matchesDay(expr, date)
  )
}

/** Four years covers Feb 29 without letting a nonsense expression spin. */
const HORIZON_MINUTES = 4 * 366 * 24 * 60

/**
 * The first minute strictly after `from` that the expression matches, or
 * undefined when nothing does inside the horizon (`0 0 30 2 *` — February 30th).
 * Walks minute by minute, skipping whole days and months when their fields rule
 * them out, so a yearly schedule costs thousands of steps rather than millions.
 */
export function next(expr: Expression, from: Date = new Date()): Date | undefined {
  const cursor = new Date(from.getTime())
  cursor.setSeconds(0, 0)
  cursor.setMinutes(cursor.getMinutes() + 1)

  for (let step = 0; step < HORIZON_MINUTES; step++) {
    if (!expr.month.has(cursor.getMonth() + 1)) {
      cursor.setMonth(cursor.getMonth() + 1, 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }
    if (!matchesDay(expr, cursor)) {
      cursor.setDate(cursor.getDate() + 1)
      cursor.setHours(0, 0, 0, 0)
      continue
    }
    if (!expr.hour.has(cursor.getHours())) {
      cursor.setHours(cursor.getHours() + 1, 0, 0, 0)
      continue
    }
    if (!expr.minute.has(cursor.getMinutes())) {
      cursor.setMinutes(cursor.getMinutes() + 1, 0, 0)
      continue
    }
    return new Date(cursor.getTime())
  }
  return undefined
}

/** "in 4m", "in 2h 10m" — what the user reads next to a schedule. */
export function until(target: Date, from: Date = new Date()) {
  const ms = target.getTime() - from.getTime()
  if (ms <= 0) return "now"
  const minutes = Math.round(ms / 60000)
  if (minutes < 60) return `in ${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rest = minutes - hours * 60
  if (hours < 24) return rest ? `in ${hours}h ${rest}m` : `in ${hours}h`
  const days = Math.floor(hours / 24)
  const restHours = hours - days * 24
  return restHours ? `in ${days}d ${restHours}h` : `in ${days}d`
}

export * as Cron from "./cron"
