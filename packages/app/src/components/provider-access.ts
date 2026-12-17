import type { Config, Provider } from "@trapgaint-ai/sdk/v2/client"

export function disconnectAction(provider: Pick<Provider, "id" | "source">, config: Config) {
  // Environment credentials belong to the parent process. Deleting a saved key cannot disconnect them.
  if (provider.source === "env") return "disable"
  const item = config.provider?.[provider.id]
  const custom =
    (item?.npm === "@ai-sdk/openai-compatible" || item?.npm === "@ai-sdk/anthropic") &&
    Object.keys(item.models ?? {}).length > 0
  if (custom) return "remove-and-disable"
  if (provider.source === "config") return "disable"
  return "remove"
}

export function providerAccessPatch(disabled: readonly string[] = [], id: string, enabled: boolean) {
  const next = enabled
    ? disabled.filter((entry) => entry !== id)
    : disabled.includes(id)
      ? [...disabled]
      : [...disabled, id]
  return { disabled_providers: next }
}
