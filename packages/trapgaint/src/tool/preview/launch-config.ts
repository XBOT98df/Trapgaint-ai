import fs from "fs/promises"
import path from "path"
import { Effect, Schema } from "effect"

/**
 * `launch.json` — the per-project record of how to start this app.
 *
 * Kept as a file the user can read and edit rather than tool arguments, so the
 * agent does not re-guess the dev command every session and the human can
 * correct it once. `preview_start` only ever reads it; creating or changing it
 * goes through the ordinary `write`/`edit` tools so it is a visible, permitted
 * file change like any other, and there is no carve-out that lets a preview
 * call quietly write into `.trapgaint/`.
 */

export const Configuration = Schema.Struct({
  name: Schema.String,
  runtimeExecutable: Schema.optional(Schema.String),
  runtimeArgs: Schema.optional(Schema.Array(Schema.String)),
  port: Schema.optional(Schema.Number),
  url: Schema.optional(Schema.String),
  cwd: Schema.optional(Schema.String),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
})
export type Configuration = Schema.Schema.Type<typeof Configuration>

export const File = Schema.Struct({
  version: Schema.optional(Schema.String),
  configurations: Schema.Array(Configuration),
})
export type File = Schema.Schema.Type<typeof File>

/** `.trapgaint/` is this project's own config directory; `.claude/` is read for compatibility. */
export const FILENAMES = [
  path.join(".trapgaint", "launch.json"),
  path.join(".claude", "launch.json"),
] as const

export const EXAMPLE = JSON.stringify(
  {
    version: "0.0.1",
    configurations: [{ name: "dev", runtimeExecutable: "bun", runtimeArgs: ["run", "dev"], port: 3000 }],
  },
  null,
  2,
)

const decode = Schema.decodeUnknownEffect(File)

export type Loaded = {
  readonly file: File
  /** Absolute path the entries came from, for error messages that can be acted on. */
  readonly source: string
}

/** Reads the first `launch.json` that exists. Absent is not an error here — the caller words it. */
export const load = Effect.fn("PreviewLaunch.load")(function* (directory: string) {
  for (const relative of FILENAMES) {
    const absolute = path.join(directory, relative)
    const raw = yield* Effect.tryPromise(() => fs.readFile(absolute, "utf8")).pipe(Effect.orElseSucceed(() => undefined))
    if (raw === undefined) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch (cause) {
      return yield* Effect.fail(
        new Error(`${absolute} is not valid JSON: ${cause instanceof Error ? cause.message : String(cause)}`),
      )
    }
    const file = yield* decode(parsed).pipe(
      Effect.mapError(() => new Error(`${absolute} does not match the launch.json schema.\n\nExpected:\n${EXAMPLE}`)),
    )
    return { file, source: absolute } satisfies Loaded
  }
  return undefined
})

/**
 * Where the preview should point. `url` wins so a project served over https, on a
 * hostname, or behind a proxy can say so; otherwise it is the port.
 *
 * A localhost `url` has to be a bare origin on the entry's own port: a path would
 * be silently dropped by the reload logic, and a mismatched port would attach the
 * preview to a server this entry does not control.
 */
export function origin(configuration: Configuration): string {
  if (configuration.url) {
    const parsed = parse(configuration.url, configuration.name)
    if (isLocal(parsed.hostname)) {
      if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
        throw new Error(
          `Configuration "${configuration.name}" has a localhost url with a path (${configuration.url}). Use the bare origin and navigate afterwards.`,
        )
      }
      const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80))
      if (configuration.port !== undefined && port !== configuration.port) {
        throw new Error(
          `Configuration "${configuration.name}" has url ${configuration.url} but port ${configuration.port}. They must agree.`,
        )
      }
    }
    return parsed.origin
  }
  if (configuration.port === undefined) {
    throw new Error(`Configuration "${configuration.name}" needs either a "port" or a "url".`)
  }
  return `http://localhost:${configuration.port}`
}

function parse(url: string, name: string) {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`Configuration "${name}" has an unparseable url: ${url}`)
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Configuration "${name}" must use http or https, not ${parsed.protocol}`)
  }
  return parsed
}

export function isLocal(hostname: string) {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1" ||
    hostname.endsWith(".localhost")
  )
}

/** An entry with a `url` and no command describes a server someone else is running. */
export function attachOnly(configuration: Configuration) {
  return configuration.url !== undefined && !configuration.runtimeExecutable
}

export function select(loaded: Loaded, name: string) {
  const match = loaded.file.configurations.find((entry) => entry.name === name)
  if (match) return match
  const names = loaded.file.configurations.map((entry) => `"${entry.name}"`)
  throw new Error(
    `No configuration named "${name}" in ${loaded.source}. It has ${names.length ? names.join(", ") : "no configurations"}.`,
  )
}

export * as PreviewLaunch from "./launch-config"
