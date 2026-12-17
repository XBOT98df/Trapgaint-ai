export * as PulseAccount from "./pulse-account"

import { Option, Schema } from "effect"
import { setTimeout } from "node:timers/promises"
import { Pulse } from "./pulse"

const Device = Schema.Struct({
  device_code: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{43}$/)),
  user_code: Schema.String.check(Schema.isPattern(/^[A-HJ-NP-Z2-9]{8}$/)),
  interval: Schema.Int,
  expires_in: Schema.Int,
})
const Token = Schema.Struct({ access_token: Schema.String, expires_in: Schema.Int })
const Balance = Schema.Struct({
  verified: Schema.Literal(true),
  email: Schema.String,
  allowance: Schema.Int,
  remaining: Schema.Int,
  used: Schema.Int,
  held: Schema.Int,
  resetsAt: Schema.Int,
  requests: Schema.Int,
  input: Schema.Int,
  output: Schema.Int,
  cached: Schema.Int,
})
export const Status = Schema.Union([
  Schema.Struct({ status: Schema.Literals(["signed_out", "unavailable", "expired"]) }),
  Schema.Struct({ status: Schema.Literal("connected"), ...Balance.fields }),
]).annotate({ identifier: "PulseStatus" })

export async function start(signup = false, signal?: AbortSignal) {
  const response = await request("device/start", { body: {}, signal })
  if (!response.ok) throw new Error("TrapGaint sign-in is unavailable. Please try again.")
  const device = Schema.decodeUnknownSync(Device)(await response.json())
  const url = new URL("/login", Pulse.origin)
  url.searchParams.set("device", device.user_code)
  if (signup) url.searchParams.set("flow", "signup")
  const until = Date.now() + Math.min(600, device.expires_in) * 1000
  return {
    url: url.href,
    instructions: "Confirm code: " + device.user_code,
    async poll(cancel?: AbortSignal) {
      while (Date.now() < until) {
        await setTimeout(Math.max(1, device.interval) * 1000, undefined, { signal: cancel })
        const result = await request("device/token", { body: { device_code: device.device_code }, signal: cancel })
        if (result.status === 202) continue
        if (!result.ok) break
        const token = Schema.decodeUnknownSync(Token)(await result.json())
        if (!Pulse.isToken(token.access_token) || token.expires_in <= 0) break
        return token
      }
      throw new Error("This sign-in request expired or was declined. Start again in TrapGaint.")
    },
  }
}

export async function usage(token?: string): Promise<typeof Status.Type> {
  if (!token) return { status: "signed_out" }
  if (!Pulse.isToken(token)) return { status: "expired" }
  const result = await request("account", { token }).catch(() => undefined)
  if (result?.status === 401 || result?.status === 403) return { status: "expired" }
  if (!result?.ok) return { status: "unavailable" }
  const data = Schema.decodeUnknownOption(Balance)(await result.json().catch(() => undefined))
  if (Option.isNone(data)) return { status: "unavailable" }
  return { ...data.value, status: "connected" }
}

export async function logout(token: string) {
  if (!Pulse.isToken(token)) return
  const result = await request("logout", { token, body: {} }).catch(() => undefined)
  return result?.ok || result?.status === 401
}

function request(path: string, input: { token?: string; body?: object; signal?: AbortSignal }) {
  const timeout = AbortSignal.timeout(path === "logout" ? 5000 : 12000)
  return fetch(Pulse.origin + "/api/" + path, {
    method: input.body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      ...(input.token && { Authorization: "Bearer " + input.token }),
    },
    redirect: "error",
    cache: "no-store",
    signal: input.signal ? AbortSignal.any([input.signal, timeout]) : timeout,
    body: JSON.stringify(input.body),
  })
}
