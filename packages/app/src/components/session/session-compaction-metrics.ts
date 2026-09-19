import type { AssistantMessage, Message } from "@trapgaint-ai/sdk/v2/client"

/* How full the context window is *as the server measures it when it decides to compact* —
   which is not the same number as `session-context-metrics.ts` reports.

   That module divides by `limit.context`, the raw window, and counts reasoning tokens. The
   runtime does neither: it compacts at `usable()`, which is the window (or the input limit,
   when the model publishes one) minus room for the reply, and it counts only the tokens that
   are actually re-sent. So a session can read 62% "of the window" while sitting at 80% of the
   distance to an automatic summarisation. This is the second number.

   Mirrored from packages/trapgaint/src/session/overflow.ts. Kept in step by hand: the rule
   lives in the runtime and there is no wire field for it, so if `usable()` changes there it
   has to change here too. */

/* packages/trapgaint/src/provider/transform.ts. The server lets
   TRAPGAINT_EXPERIMENTAL_OUTPUT_TOKEN_MAX override this and does not publish the flag, so a
   session started with it set reads slightly off here — it is experimental and unset by
   default, which is the only reason mirroring the constant is good enough. */
const OUTPUT_TOKEN_MAX = 32_000

/* COMPACTION_BUFFER in overflow.ts. */
const COMPACTION_BUFFER = 20_000

export type CompactionLimit = {
  context: number
  input?: number
  output: number
}

type CompactionModel = {
  name?: string
  limit: CompactionLimit
}

type CompactionProvider = {
  models: Record<string, CompactionModel | undefined>
}

/* The `compaction` block of the server config, narrowed to the two fields the threshold
   depends on. `auto: false` means the runtime never summarises on its own — it lets the
   request fail instead — so there is no "until auto-compaction" to report. */
export type CompactionConfig = {
  auto?: boolean
  reserved?: number
}

export type CompactionUsage = {
  used: number
  budget: number
  /* One decimal place, as the context_remaining tool reports it. */
  percent: number
  modelLabel: string
  /* The provider the reading was taken on. Named in the tooltip when the window had to be
     borrowed, so a denominator that did not come from this provider is never anonymous. */
  providerID: string
  /* True when this provider publishes no window for the model and `budget` was derived from
     what the rest of the catalogue publishes for it instead — see borrowLimit. The reading is
     then a good estimate rather than a number the provider stands behind, and the only honest
     way to show a percentage like that is to say where its denominator came from. */
  borrowed: boolean
}

/** What the runtime will let a session grow to before it summarises. */
export function usableBeforeCompaction(limit: CompactionLimit, compaction?: CompactionConfig) {
  if (limit.context === 0) return 0
  const maxOutput = Math.min(limit.output, OUTPUT_TOKEN_MAX) || OUTPUT_TOKEN_MAX
  const reserved = compaction?.reserved
  /* Two different defaults on purpose: a model with no separate input limit shares one
     window with its own reply, so the whole output allowance comes out of it. */
  return limit.input
    ? Math.max(0, limit.input - (reserved ?? Math.min(COMPACTION_BUFFER, maxOutput)))
    : Math.max(0, limit.context - (reserved ?? maxOutput))
}

/* Deliberately excludes `reasoning`: overflow.ts does, because thinking tokens are billed
   but not re-sent, so they never occupy the next request's window. */
function count(message: AssistantMessage) {
  const tokens = message.tokens
  return tokens.total || tokens.input + tokens.output + tokens.cache.read + tokens.cache.write
}

/* Provider token accounting only lands on an assistant message once a step finishes, so the
   freshest real occupancy is the last assistant message that reported a non-zero count.
   Anything after it is the turn in flight, which nothing has billed yet. */
function lastReported(messages: Message[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message?.role !== "assistant") continue
    const used = count(message)
    if (used > 0) return { message, used }
  }
  return undefined
}

function percentOf(part: number, whole: number) {
  if (whole <= 0) return 0
  return Math.min(100, Math.round((part / whole) * 1000) / 10)
}

/* Gateways and aggregators routinely list a model with no limits at all — `{ context: 0, output: 0 }`
   — because they resell somebody else's model and never fill the field in. A window is a property of
   the model, not of the reseller, so when the session's own provider publishes nothing, take the
   window from the providers in the same catalogue that do publish one for that exact model id.

   The most frequently published pair wins, largest context breaking a tie: with 200-odd providers
   listing the same model, agreement is the signal, and one gateway with a nonsense number should not
   be able to redefine the model. No per-provider branch and no hardcoded table of models — only what
   the catalogue itself already says. */
function borrowLimit(providers: Map<string, CompactionProvider>, modelID: string) {
  const tally = new Map<string, { limit: CompactionLimit; count: number }>()
  for (const provider of providers.values()) {
    const limit = provider?.models[modelID]?.limit
    if (!limit || limit.context <= 0) continue
    const key = `${limit.context}:${limit.input ?? 0}:${limit.output}`
    const seen = tally.get(key)
    if (seen) seen.count += 1
    else tally.set(key, { limit, count: 1 })
  }

  let best: { limit: CompactionLimit; count: number } | undefined
  for (const entry of tally.values()) {
    if (!best) best = entry
    else if (entry.count > best.count) best = entry
    else if (entry.count === best.count && entry.limit.context > best.limit.context) best = entry
  }
  return best?.limit
}

/**
 * How far a session has travelled toward automatic compaction, or `undefined` when there is
 * nothing real to show: no billed step yet, an unknown model, a model no provider in the
 * catalogue publishes a context window for, or auto-compaction switched off. Callers render
 * nothing in that case rather than a zeroed meter, which would read as "plenty of room" on a
 * session whose model simply isn't in the catalogue.
 */
export function getCompactionUsage(input: {
  messages?: Message[]
  providers?: Map<string, CompactionProvider>
  compaction?: CompactionConfig
}): CompactionUsage | undefined {
  if (input.compaction?.auto === false) return undefined
  const reported = lastReported(input.messages ?? [])
  if (!reported) return undefined

  const providers = input.providers
  const model = providers?.get(reported.message.providerID)?.models[reported.message.modelID]
  if (!model || !providers) return undefined

  /* The provider's own numbers first; the catalogue's consensus for this model only when the
     provider published none. See borrowLimit. */
  const own = model.limit && model.limit.context > 0 ? model.limit : undefined
  const limit = own ?? borrowLimit(providers, reported.message.modelID)
  if (!limit) return undefined

  const budget = usableBeforeCompaction(limit, input.compaction)
  if (budget === 0) return undefined

  return {
    used: reported.used,
    budget,
    percent: percentOf(reported.used, budget),
    modelLabel: model.name ?? reported.message.modelID,
    providerID: reported.message.providerID,
    borrowed: !own,
  }
}
