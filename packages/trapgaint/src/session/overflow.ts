import type { Config } from "@/config/config"
import { ConfigV1 } from "@trapgaint-ai/core/v1/config/config"
import { SessionV1 } from "@trapgaint-ai/core/v1/session"
import type { Provider } from "@/provider/provider"
import { ProviderTransform } from "@/provider/transform"
import type { MessageV2 } from "./message-v2"

const COMPACTION_BUFFER = 20_000

export function usable(input: { cfg: ConfigV1.Info; model: Provider.Model; outputTokenMax?: number }) {
  const context = input.model.limit.context
  if (context === 0) return 0

  const maxOutput = ProviderTransform.maxOutputTokens(input.model, input.outputTokenMax)
  // `reserved` used to be subtracted only on the `limit.input` branch, so on every model
  // that doesn't declare one — most of them — the documented compaction buffer did
  // nothing. The two defaults differ on purpose: without an input limit, output shares the
  // context window, so the whole output allowance has to come out of it.
  const reserved = input.cfg.compaction?.reserved
  return input.model.limit.input
    ? Math.max(0, input.model.limit.input - (reserved ?? Math.min(COMPACTION_BUFFER, maxOutput)))
    : Math.max(0, context - (reserved ?? maxOutput))
}

export function isOverflow(input: {
  cfg: ConfigV1.Info
  tokens: SessionV1.Assistant["tokens"]
  model: Provider.Model
  outputTokenMax?: number
}) {
  if (input.cfg.compaction?.auto === false) return false
  if (input.model.limit.context === 0) return false

  const count =
    input.tokens.total || input.tokens.input + input.tokens.output + input.tokens.cache.read + input.tokens.cache.write
  return count >= usable(input)
}
