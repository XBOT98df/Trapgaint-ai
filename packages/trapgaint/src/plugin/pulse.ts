import type { Hooks } from "@trapgaint-ai/plugin"
import { Pulse } from "@trapgaint-ai/core/pulse"
import { PulseAccount } from "@trapgaint-ai/core/pulse-account"

export async function PulseAuthPlugin(): Promise<Hooks> {
  return {
    auth: {
      provider: Pulse.id,
      methods: [
        {
          type: "oauth",
          label: "Sign in to TrapGaint",
          async authorize(inputs) {
            const attempt = await PulseAccount.start(inputs?.flow === "signup")
            return {
              url: attempt.url,
              instructions: attempt.instructions,
              method: "auto",
              async callback() {
                const result = await attempt.poll().catch(() => undefined)
                if (!result) return { type: "failed" }
                return { type: "success", key: result.access_token }
              },
            }
          },
        },
      ],
    },
  }
}
