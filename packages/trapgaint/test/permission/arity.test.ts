import { test, expect } from "bun:test"
import { BashArity } from "../../src/permission/arity"

test("arity 1 - unknown commands default to first token", () => {
  expect(BashArity.prefix(["unknown", "command", "subcommand"])).toEqual(["unknown"])
  expect(BashArity.prefix(["touch", "foo.txt"])).toEqual(["touch"])
})

test("arity 2 - two token commands", () => {
  expect(BashArity.prefix(["git", "checkout", "main"])).toEqual(["git", "checkout"])
  expect(BashArity.prefix(["docker", "run", "nginx"])).toEqual(["docker", "run"])
})

test("arity 3 - three token commands", () => {
  expect(BashArity.prefix(["aws", "s3", "ls", "my-bucket"])).toEqual(["aws", "s3", "ls"])
  expect(BashArity.prefix(["npm", "run", "dev", "script"])).toEqual(["npm", "run", "dev"])
})

test("longest match wins - nested prefixes", () => {
  expect(BashArity.prefix(["docker", "compose", "up", "service"])).toEqual(["docker", "compose", "up"])
  expect(BashArity.prefix(["consul", "kv", "get", "config"])).toEqual(["consul", "kv", "get"])
})

test("exact length matches", () => {
  expect(BashArity.prefix(["git", "checkout"])).toEqual(["git", "checkout"])
  expect(BashArity.prefix(["npm", "run", "dev"])).toEqual(["npm", "run", "dev"])
})

test("edge cases", () => {
  expect(BashArity.prefix([])).toEqual([])
  expect(BashArity.prefix(["single"])).toEqual(["single"])
  expect(BashArity.prefix(["git"])).toEqual(["git"])
})

// shell.ts persists `prefix(tokens).join(" ") + " *"` as an allow rule, so any token
// this drops is a token the rule stops constraining. Counting `-C` as git's
// subcommand produced `git -C *`, which allows `git -C /repo push --force`.
test("flags do not count as subcommand tokens", () => {
  expect(BashArity.prefix(["git", "-C", "/repo", "status"])).toEqual(["git", "-C", "/repo", "status"])
  expect(BashArity.prefix(["git", "-c", "core.pager=cat", "diff"])).toEqual(["git", "-c", "core.pager=cat", "diff"])
  expect(BashArity.prefix(["kubectl", "-n", "kube-system", "get", "pods"])).toEqual([
    "kubectl",
    "-n",
    "kube-system",
    "get",
  ])
  // `--flag=value` carries its own value, so the next token is still a subcommand.
  expect(BashArity.prefix(["docker", "--context=prod", "compose", "up", "web"])).toEqual([
    "docker",
    "--context=prod",
    "compose",
    "up",
  ])
})

test("flags before an arity-1 command still collapse to the command", () => {
  expect(BashArity.prefix(["ls", "-la"])).toEqual(["ls"])
  expect(BashArity.prefix(["cat", "-n", "file.txt"])).toEqual(["cat"])
  expect(BashArity.prefix(["tail", "-f", "log.txt"])).toEqual(["tail"])
})

// A flag that swallowed the subcommand leaves the arity unsatisfied. Returning the
// first token would hand back `git`, so `git --version` would approve every git
// command; the whole command is the safe answer.
test("an unsatisfied arity keeps the whole command", () => {
  expect(BashArity.prefix(["git", "--version"])).toEqual(["git", "--version"])
  expect(BashArity.prefix(["docker", "--help"])).toEqual(["docker", "--help"])
})
