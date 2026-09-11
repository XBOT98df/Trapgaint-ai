export * as ConfigVariable from "./variable"

import path from "path"
import os from "os"
import { Filesystem } from "@/util/filesystem"
import { InvalidError } from "@trapgaint-ai/core/v1/config/error"

type ParseSource =
  | {
      type: "path"
      path: string
    }
  | {
      type: "virtual"
      source: string
      dir: string
    }

type SubstituteInput = ParseSource & {
  text: string
  missing?: "error" | "empty"
  env?: Record<string, string>
  /**
   * How to encode a substituted value for the text it lands in. Config bodies
   * are parsed as JSONC afterwards, so a value carrying a quote or a backslash
   * has to be escaped: raw, a `\` breaks the parse outright and a `"` closes the
   * string and lets the rest of the value inject config keys of its own. Lone
   * values that are never re-parsed — a URL, a header — take "raw". Defaults to
   * "json", so a call site that forgets is the safe one.
   */
  encode?: "json" | "raw"
}

function source(input: ParseSource) {
  return input.type === "path" ? input.path : input.source
}

function dir(input: ParseSource) {
  return input.type === "path" ? path.dirname(input.path) : input.dir
}

/** Apply {env:VAR} and {file:path} substitutions to config text. */
export async function substitute(input: SubstituteInput) {
  const missing = input.missing ?? "error"
  // `JSON.stringify(x).slice(1, -1)` is the escaped body of a JSON string
  // literal without its quotes — the token already sits inside quotes that the
  // config text supplies.
  const encode =
    input.encode === "raw" ? (value: string) => value : (value: string) => JSON.stringify(value).slice(1, -1)
  let text = input.text.replace(/\{env:([^}]+)\}/g, (_, varName) => {
    return encode((input.env?.[varName] ?? process.env[varName]) || "")
  })

  const fileMatches = Array.from(text.matchAll(/\{file:[^}]+\}/g))
  if (!fileMatches.length) return text

  const configDir = dir(input)
  const configSource = source(input)
  let out = ""
  let cursor = 0

  for (const match of fileMatches) {
    const token = match[0]
    const index = match.index
    out += text.slice(cursor, index)

    const lineStart = text.lastIndexOf("\n", index - 1) + 1
    const prefix = text.slice(lineStart, index).trimStart()
    if (prefix.startsWith("//")) {
      out += token
      cursor = index + token.length
      continue
    }

    let filePath = token.replace(/^\{file:/, "").replace(/\}$/, "")
    if (filePath.startsWith("~/")) {
      filePath = path.join(os.homedir(), filePath.slice(2))
    }

    const resolvedPath = path.isAbsolute(filePath) ? filePath : path.resolve(configDir, filePath)
    const fileContent = (
      await Filesystem.readText(resolvedPath).catch((error: NodeJS.ErrnoException) => {
        if (missing === "empty") return ""

        const errMsg = `bad file reference: "${token}"`
        if (error.code === "ENOENT") {
          throw new InvalidError(
            {
              path: configSource,
              message: errMsg + ` ${resolvedPath} does not exist`,
            },
            { cause: error },
          )
        }
        throw new InvalidError({ path: configSource, message: errMsg }, { cause: error })
      })
    ).trim()

    out += encode(fileContent)
    cursor = index + token.length
  }

  out += text.slice(cursor)
  return out
}
