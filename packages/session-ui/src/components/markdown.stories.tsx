// @ts-nocheck
import * as mod from "./markdown"
import { create } from "@trapgaint-ai/ui/storybook/scaffold"
import { markdown } from "@trapgaint-ai/ui/storybook/fixtures"

const docs = `### Overview
Render sanitized Markdown with code blocks, inline code, and safe links.

Pair with \`Code\` for standalone code views.

### API
- Required: \`text\` Markdown string.
- Uses the Marked context provider for parsing and sanitization.

### Variants and states
- Code blocks include copy buttons when rendered.

### Behavior
- Sanitizes HTML and auto-converts inline URL code to links.
- Adds copy buttons to code blocks.

### Accessibility
- Copy buttons include aria-labels from i18n.
- TODO: confirm link target behavior in sanitized output.

### Theming/tokens
- Uses \`data-component="markdown"\` and related slots for styling.

`

const story = create({
  title: "UI/Markdown",
  mod,
  args: {
    text: markdown,
  },
})

export default {
  title: "UI/Markdown",
  id: "components-markdown",
  component: story.meta.component,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component: docs,
      },
    },
  },
}

export const Basic = story.Basic

const syntaxReference = `Normal prose stays in the interface typeface while \`const answer = 42\` and \`src/components/markdown.tsx\` use JetBrains Mono.

\`\`\`shell
# Fetch a streamed response from Claude
curl https://api.anthropic.com/v1/messages \\
  --header "x-api-key: $ANTHROPIC_API_KEY" \\
  --header "anthropic-version: 2023-06-01" \\
  --header "content-type: application/json" \\
  --data '{"model":"claude-opus-5","max_tokens":1024,"messages":[{"role":"user","content":"Hello, Claude"}]}'
\`\`\`

\`\`\`json
{
  "model": "claude-opus-5",
  "stream": true,
  "max_tokens": 1024,
  "metadata": { "request_id": "req_01" }
}
\`\`\`

\`\`\`tsx
// Comments, types, properties, constants, and functions exercise the palette.
type Message = { role: "user" | "assistant"; content: string }
const messages: Message[] = [{ role: "user", content: "Hello, Claude" }]
export function Transcript() {
  return <pre data-count={messages.length}>{JSON.stringify(messages, null, 2)}</pre>
}
\`\`\`

\`\`\`unknown-language
plain fallback content stays readable: --flag value /a/very/long/path/that/exercises/horizontal/scrolling/without/changing/the/surrounding/layout
\`\`\``

export const SyntaxReference = {
  args: {
    text: syntaxReference,
  },
}
