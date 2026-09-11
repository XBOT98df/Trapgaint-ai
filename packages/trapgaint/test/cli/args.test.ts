import { describe, expect, test } from "bun:test"
import type { CommandModule } from "yargs"
import yargs from "yargs"
import { McpAddCommand } from "../../src/cli/cmd/mcp"
import { RunCommand } from "../../src/cli/cmd/run"

/**
 * An `array: true` option is greedy in yargs: it keeps consuming tokens until the next
 * flag. With a positional sitting behind it that means the positional never gets
 * anything — `run -f shot.png what is this` put the whole prompt into `--file`.
 * `nargs: 1` is what bounds a flag to a single value.
 */
function parse(command: CommandModule<any, any>, argv: string) {
  let captured: Record<string, any> | undefined
  yargs([])
    .parserConfiguration({ "populate--": true })
    .command({ ...command, handler: (args) => void (captured = args) })
    .fail((msg, err) => {
      throw err ?? new Error(msg)
    })
    .parse(argv)
  if (!captured) throw new Error(`no handler ran for: ${argv}`)
  return captured
}

describe("run argument parsing", () => {
  test("--file takes one path and leaves the message alone", () => {
    const args = parse(RunCommand, "run -f shot.png what is in this image")
    expect(args.file).toEqual(["shot.png"])
    expect(args.message).toEqual(["what", "is", "in", "this", "image"])
  })

  test("--file repeats to attach several files", () => {
    const args = parse(RunCommand, "run -f one.png --file two.png compare these")
    expect(args.file).toEqual(["one.png", "two.png"])
    expect(args.message).toEqual(["compare", "these"])
  })

  test("the message still parses with the flag after it", () => {
    const args = parse(RunCommand, "run describe this -f shot.png")
    expect(args.file).toEqual(["shot.png"])
    expect(args.message).toEqual(["describe", "this"])
  })
})

describe("mcp add argument parsing", () => {
  test("--env before the name leaves the name intact", () => {
    const args = parse(McpAddCommand, "add my-server --env FOO=bar -- npx some-server")
    expect(args.env).toEqual(["FOO=bar"])
    expect(args.name).toBe("my-server")
    expect(args["--"]).toEqual(["npx", "some-server"])
  })

  test("--env and --header do not swallow the name positional", () => {
    const args = parse(McpAddCommand, "add --env FOO=bar --header X-Key=abc my-server")
    expect(args.env).toEqual(["FOO=bar"])
    expect(args.header).toEqual(["X-Key=abc"])
    expect(args.name).toBe("my-server")
  })
})
