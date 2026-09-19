import { describe, expect, test } from "bun:test"
import fs from "fs/promises"
import path from "path"

import { ConfigAgent } from "../../src/config/agent"
import { tmpdir } from "../fixture/fixture"

const write = async (dir: string, file: string, content: string) => {
  const target = path.join(dir, file)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, content)
}

describe("ConfigAgent.load", () => {
  // A file with only frontmatter has no prompt to contribute. Emitting `prompt: ""`
  // claimed it did: `agent.ts`'s `value.prompt ?? item.prompt` keeps an empty
  // string, so pinning a model for a native agent silently dropped that agent's
  // built-in system prompt.
  test("a frontmatter-only file contributes no prompt", async () => {
    await using tmp = await tmpdir()
    await write(tmp.path, "agent/explore.md", "---\nmodel: anthropic/claude-3\n---\n")

    const result = await ConfigAgent.load(tmp.path)
    expect(result["explore"]).toBeDefined()
    expect(result["explore"].model).toBe("anthropic/claude-3")
    expect("prompt" in result["explore"]).toBe(false)
  })

  test("the body becomes the prompt", async () => {
    await using tmp = await tmpdir()
    await write(tmp.path, "agent/reviewer.md", "---\ndescription: Reviews code\n---\n\nBe picky.\n")

    const result = await ConfigAgent.load(tmp.path)
    expect(result["reviewer"].prompt).toBe("Be picky.")
    expect(result["reviewer"].description).toBe("Reviews code")
  })

  // The body is spread after the frontmatter, so an empty one used to overwrite an
  // explicit `prompt:` key with "".
  test("an empty body leaves a frontmatter prompt alone", async () => {
    await using tmp = await tmpdir()
    await write(tmp.path, "agents/writer.md", "---\nprompt: From frontmatter\n---\n\n   \n")

    const result = await ConfigAgent.load(tmp.path)
    expect(result["writer"].prompt).toBe("From frontmatter")
  })

  test("a body overrides a frontmatter prompt", async () => {
    await using tmp = await tmpdir()
    await write(tmp.path, "agents/writer.md", "---\nprompt: From frontmatter\n---\n\nFrom body\n")

    const result = await ConfigAgent.load(tmp.path)
    expect(result["writer"].prompt).toBe("From body")
  })
})

describe("ConfigAgent.loadMode", () => {
  test("a frontmatter-only file contributes no prompt", async () => {
    await using tmp = await tmpdir()
    await write(tmp.path, "mode/plan.md", "---\nmodel: anthropic/claude-3\n---\n")

    const result = await ConfigAgent.loadMode(tmp.path)
    expect(result["plan"]).toBeDefined()
    expect(result["plan"].mode).toBe("primary")
    expect("prompt" in result["plan"]).toBe(false)
  })

  test("the body becomes the prompt", async () => {
    await using tmp = await tmpdir()
    await write(tmp.path, "modes/focus.md", "---\nmodel: anthropic/claude-3\n---\n\nStay on task.\n")

    const result = await ConfigAgent.loadMode(tmp.path)
    expect(result["focus"].prompt).toBe("Stay on task.")
    expect(result["focus"].mode).toBe("primary")
  })
})
