import type { Component, JSX } from "solid-js"
import { createMemo, Show, splitProps } from "solid-js"
import { Mark } from "./logo"
import sprite from "./provider-icons/sprite.svg"
import { iconNames, type IconName } from "./provider-icons/types"

export type ProviderIconProps = JSX.SVGElementTags["svg"] & {
  id: string
}

export const ProviderIcon: Component<ProviderIconProps> = (props) => {
  const [local, rest] = splitProps(props, ["id", "class", "classList"])
  const resolved = createMemo(() => (iconNames.includes(local.id as IconName) ? local.id : "synthetic"))
  return (
    <svg
      data-component="provider-icon"
      {...rest}
      classList={{
        ...local.classList,
        [local.class ?? ""]: !!local.class,
      }}
    >
      <Show when={local.id === "trapgaint-pulse"} fallback={<use href={`${sprite}#${resolved()}`} />}>
        <Mark fill="currentColor" />
      </Show>
    </svg>
  )
}

const ICON_PATTERNS: Array<[RegExp, IconName]> = [
  [/claude|anthropic/i, "anthropic"],
  [/gpt|chatgpt|codex|openai|\bo[1-4][-\s]|\bo[1-4]$/i, "openai"],
  [/gemini|palm|bard|google/i, "google"],
  [/grok|\bxai\b/i, "xai"],
  [/llama/i, "llama"],
  [/deepseek/i, "deepseek"],
  [/mistral|mixtral|codestral|pixtral/i, "mistral"],
  [/command-r|\bcohere\b|c4ai/i, "cohere"],
  [/qwen|\balibaba\b|tongyi/i, "alibaba"],
  [/minimax|abab/i, "minimax"],
  [/glm|chatglm|zhipu/i, "zhipuai"],
  [/moonshot|kimi/i, "moonshotai"],
  [/nemotron|nvidia/i, "nvidia"],
  [/cerebras/i, "cerebras"],
  [/\bgroq\b/i, "groq"],
  [/perplexity|pplx/i, "perplexity"],
  [/fireworks/i, "fireworks-ai"],
  [/together/i, "togetherai"],
  [/deepinfra/i, "deepinfra"],
  [/novita/i, "novita-ai"],
  [/siliconflow/i, "siliconflow"],
  [/stepfun/i, "stepfun"],
]

function matchIcon(value: string): IconName | undefined {
  for (const [pattern, icon] of ICON_PATTERNS) {
    if (pattern.test(value)) return icon
  }
}

export function inferProviderIcon(
  providerID: string,
  hints?: {
    providerName?: string
    modelIDs?: string[]
    modelNames?: string[]
  },
): string {
  if (providerID === "trapgaint-pulse" || iconNames.includes(providerID as IconName)) return providerID

  if (hints?.providerName) {
    const fromName = matchIcon(hints.providerName)
    if (fromName) return fromName
  }

  const tokens = [...(hints?.modelIDs ?? []), ...(hints?.modelNames ?? [])]
  if (tokens.length === 0) return "synthetic"

  const votes = new Map<string, number>()
  for (const token of tokens) {
    const icon = matchIcon(token)
    if (icon) votes.set(icon, (votes.get(icon) ?? 0) + 1)
  }

  if (votes.size === 0) return "synthetic"

  let best = "synthetic"
  let bestCount = 0
  for (const [icon, count] of votes) {
    if (count > bestCount) {
      best = icon
      bestCount = count
    }
  }
  return best
}
