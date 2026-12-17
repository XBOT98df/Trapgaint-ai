export * as Pulse from "./pulse"

import type { ModelsDev } from "./models-dev"

// Pulse has its own credential scope. Old console credentials must never follow a gateway change.
export const id = "trapgaint-pulse"
export const modelID = "gpt-6.3-astra"
const local = process.env.TRAPGAINT_PULSE_ORIGIN
const isolated =
  process.env.TRAPGAINT_FRESH_PROFILE && process.env.TRAPGAINT_FRESH_PROFILE === process.env.TRAPGAINT_TEST_HOME
export const origin =
  local &&
  (/^http:\/\/(127\.0\.0\.1|localhost):[0-9]+$/.test(local) ||
    (isolated && local === "https://trapgaint-otp.go.altare.global"))
    ? local
    : "https://trapgaint.bond"
export function isToken(value: string) {
  return /^tg_[A-Za-z0-9_-]{43}$/.test(value)
}

export const provider = {
  id,
  name: "TrapGaint Pulse",
  env: [],
  api: origin + "/api/pulse/v1",
  // This gateway accepts /responses only. The compatible SDK uses /chat/completions.
  npm: "@ai-sdk/openai",
  models: {
    [modelID]: {
      id: modelID,
      name: "GPT-6.3 Astra",
      family: "gpt-astra",
      release_date: "2026-12-11",
      reasoning: true,
      temperature: false,
      tool_call: true,
      attachment: true,
      cost: { input: 8, output: 40, cache_read: 0.4 },
      modalities: { input: ["text", "image"], output: ["text"] },
      // Use conservative client budgets until the gateway publishes its own limits.
      limit: { context: 200_000, output: 32_768 },
    },
  },
} satisfies ModelsDev.Provider

export function catalog(data: Record<string, ModelsDev.Provider>): Record<string, ModelsDev.Provider> {
  const result: Record<string, ModelsDev.Provider> = { ...data, [id]: provider }
  // Old desktop builds cached the retired Zen endpoints in models.json.
  if (data.trapgaint?.api === "https://trapgaint.studio/zen/v1") delete result.trapgaint
  if (data["trapgaint-go"]?.api === "https://trapgaint.studio/zen/go/v1") delete result["trapgaint-go"]
  return result
}
