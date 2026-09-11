import katex from "katex"
import { Marked, type MarkedExtension, type Tokens } from "marked"
import markedShiki from "marked-shiki"
import { GESTURES, isGesture } from "./gestures"

export function createMarkdownParser(highlight: (code: string, language: string) => string | Promise<string>) {
  return new Marked(
    {
      renderer: {
        link({ href, title, text }) {
          const titleAttr = title ? ` title="${title}"` : ""
          return `<a href="${href}"${titleAttr} class="external-link" target="_blank" rel="noopener noreferrer">${text}</a>`
        },
      },
    },
    katexExtension,
    gestureExtension,
    markedShiki({ highlight }),
  )
}

const inlineMathRegex = /^\\\(((?:\\.|[^\\\n])*?)\\\)/
const blockMathRegex = /^\$\$\n([\s\S]+?)\n\$\$(?:\n|$)/

const katexExtension: MarkedExtension = {
  extensions: [
    {
      name: "inlineKatex",
      level: "inline",
      start(src) {
        const index = src.indexOf("\\(")
        if (index === -1) return
        return index
      },
      tokenizer(src) {
        const match = src.match(inlineMathRegex)
        if (!match) return
        return {
          type: "inlineKatex",
          raw: match[0],
          text: match[1].trim(),
          displayMode: false,
        }
      },
      renderer: renderKatexToken,
    },
    {
      name: "blockKatex",
      level: "block",
      tokenizer(src) {
        const match = src.match(blockMathRegex)
        if (!match) return
        return {
          type: "blockKatex",
          raw: match[0],
          text: match[1].trim(),
          displayMode: true,
        }
      },
      renderer: renderKatexToken,
    },
  ],
}

function renderKatexToken(token: Tokens.Generic) {
  return katex.renderToString(typeof token.text === "string" ? token.text : "", {
    displayMode: token.displayMode === true,
    throwOnError: false,
  })
}

/* `:thumbs-up:` — a hand gesture, inline, at the size of the surrounding text.

   The tokenizer only claims the colons when the word between them is a gesture we ship
   (see `gestures.ts`), so everything else colon-wrapped is left as the text it is: a
   time, a Windows path, `:below:`, a bare `::`. Inline extensions run ahead of marked's
   codespan tokenizer but only ever match at a `:`, so a shortcode written inside
   backticks is still consumed by the codespan around it and shows as literal text.

   The name is checked against the list before it reaches the markup, so nothing
   user- or model-authored is interpolated into the attribute. What comes out is an
   empty span: `gesture.css` paints the artwork as its background, which keeps the icon
   out of reach of the HTML sanitizer that would otherwise strip an inline <svg>'s
   gradients or a data: URI on an <img>. */
const gestureRegex = /^:([a-z0-9][a-z0-9-]*):/

const gestureExtension: MarkedExtension = {
  extensions: [
    {
      name: "gesture",
      level: "inline",
      start(src) {
        const index = src.indexOf(":")
        if (index === -1) return
        return index
      },
      tokenizer(src) {
        const match = src.match(gestureRegex)
        if (!match) return
        const name = match[1]
        if (!isGesture(name)) return
        return { type: "gesture", raw: match[0], text: name }
      },
      renderer(token) {
        const name = typeof token.text === "string" ? token.text : ""
        if (!isGesture(name)) return ""
        return `<span data-gesture="${name}" role="img" aria-label="${GESTURES[name]}"></span>`
      },
    },
  ],
}
