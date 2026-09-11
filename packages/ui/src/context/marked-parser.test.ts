import { expect, test } from "bun:test"
import { createMarkdownParser } from "./marked-parser"

const parser = createMarkdownParser((code, language) => `<pre data-language="${language}">${code}</pre>`)

test("renders links with application attributes", async () => {
  expect(await parser.parse("[TrapGaint](https://trapgaint.studio)")).toBe(
    '<p><a href="https://trapgaint.studio" class="external-link" target="_blank" rel="noopener noreferrer">TrapGaint</a></p>\n',
  )
})

test("renders inline and block math", async () => {
  expect(await parser.parse("\\(x^2\\)")).toContain('<span class="katex">')
  expect(await parser.parse("$$\nx^2\n$$\n")).toContain('<span class="katex-display">')
})

test("uses the configured code highlighter", async () => {
  expect(await parser.parse("```ts\nconst value = 1\n```\n")).toBe('<pre data-language="ts">const value = 1</pre>\n')
})

test("renders a gesture shortcode as a labelled span", async () => {
  expect(await parser.parse("nice work :thumbs-up:")).toBe(
    '<p>nice work <span data-gesture="thumbs-up" role="img" aria-label="thumbs up"></span></p>\n',
  )
})

test("leaves colon-wrapped text that is not a gesture alone", async () => {
  expect(await parser.parse("see :below: for the rest")).toBe("<p>see :below: for the rest</p>\n")
  expect(await parser.parse("it ran at 10:30:00 today")).toBe("<p>it ran at 10:30:00 today</p>\n")
  expect(await parser.parse("guard with :constructor: nothing")).toBe("<p>guard with :constructor: nothing</p>\n")
})

test("leaves a shortcode inside code alone", async () => {
  expect(await parser.parse("`:thumbs-up:`")).toBe("<p><code>:thumbs-up:</code></p>\n")
  expect(await parser.parse("```txt\n:thumbs-up:\n```\n")).toBe('<pre data-language="txt">:thumbs-up:</pre>\n')
})
