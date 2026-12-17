// npm run and npx add project and cache node_modules/.bin directories to PATH.
// Android sh cannot exec a package's #!/usr/bin/env node script. Let sh keep
// parsing the original command, including quotes, pipelines and exit status.
import fs from "node:fs"
import path from "node:path"

const shell = process.platform === "android" ? "/system/bin/sh" : process.env.SHELL
const args = process.argv.slice(2)
if (args[0] === "-c" && args[1]) {
  const commands = new Set(args[1].match(/[a-zA-Z0-9_][a-zA-Z0-9_.-]*/g))
  const functions = []
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (!path.isAbsolute(dir) || !dir.endsWith("/node_modules/.bin")) continue
    for (const name of commands) {
      const file = path.join(dir, name)
      if (!isNodeScript(file)) continue
      commands.delete(name)
      // Preserve shell builtins and PATH precedence. Project paths may contain quotes.
      const quoted = "'" + file.replaceAll("'", "'\\''") + "'"
      functions.push(`if [ "$(command -v '${name}')" = ${quoted} ]; then function ${name} { "$TRAPGAINT_NODE" -- ${quoted} "$@"; }; fi`)
    }
  }
  if (functions.length) args[1] = [...functions, args[1]].join("\n")
}
process.execve(shell, [shell, ...args], process.env)

function isNodeScript(file) {
  try {
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return false
    const fd = fs.openSync(file, "r")
    try {
      const head = Buffer.alloc(128)
      const length = fs.readSync(fd, head)
      return /^#!\s*(?:\/\S+\/env\s+|\/\S*\/)?node(?:js)?\s*$/i.test(head.toString("utf8", 0, length).split("\n")[0])
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    // An unreadable command should get sh's normal error only when actually run.
    return false
  }
}
