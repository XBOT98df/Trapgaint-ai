import { beforeEach, describe, expect, test } from "bun:test"
import {
  clearShellTokens,
  readShellTokens,
  SHELL_TOKEN_CACHE_LIMIT,
  shellTokenKey,
  writeShellTokens,
} from "./shell-token-cache"

const tokens = (text: string) => [[text, "color:#fff"]] as [string, string][]

describe("shell token cache", () => {
  beforeEach(() => clearShellTokens())

  test("keys a command by its language", () => {
    expect(shellTokenKey("ls", "bash")).not.toBe(shellTokenKey("ls", "zsh"))
  })

  test("hands a rebuilt card the tokens the first one resolved", () => {
    expect(readShellTokens("ls -la", "bash")).toBeUndefined()
    writeShellTokens("ls -la", "bash", tokens("ls -la"))
    expect(readShellTokens("ls -la", "bash")).toEqual(tokens("ls -la"))
    expect(readShellTokens("ls -la", "zsh")).toBeUndefined()
  })

  test("does not cache a failed highlight", () => {
    writeShellTokens("ls", "bash", [])
    expect(readShellTokens("ls", "bash")).toBeUndefined()
  })

  test("forgets the oldest commands and keeps the ones still in use", () => {
    for (let index = 0; index < SHELL_TOKEN_CACHE_LIMIT; index++)
      writeShellTokens(`cmd ${index}`, "bash", tokens(`cmd ${index}`))
    // touching the oldest entry makes it the newest again
    writeShellTokens("cmd 0", "bash", tokens("cmd 0"))
    writeShellTokens("cmd new", "bash", tokens("cmd new"))
    expect(readShellTokens("cmd 0", "bash")).toEqual(tokens("cmd 0"))
    expect(readShellTokens("cmd 1", "bash")).toBeUndefined()
    expect(readShellTokens("cmd new", "bash")).toEqual(tokens("cmd new"))
  })
})
