import { expect, test } from "bun:test"
import { disconnectAction, providerAccessPatch } from "./provider-access"

test("disconnecting an environment provider skips stored credentials even when custom models exist", () => {
  const config = { provider: { anthropic: { npm: "@ai-sdk/anthropic", models: { claude: {} } } } }
  expect(disconnectAction({ id: "anthropic", source: "env" }, config)).toBe("disable")
  expect(disconnectAction({ id: "anthropic", source: "config" }, config)).toBe("remove-and-disable")
  expect(disconnectAction({ id: "google", source: "api" }, config)).toBe("remove")
})

test("a disconnect and enable cycle preserves all other disabled providers", () => {
  const before = Array.from({ length: 23 }, (_, i) => "custom-" + i)
  const first = providerAccessPatch(before, "anthropic", false)
  const second = providerAccessPatch(first.disabled_providers, "google", false)
  expect(first.disabled_providers).toEqual([...before, "anthropic"])
  expect(second.disabled_providers).toEqual([...before, "anthropic", "google"])
  expect(providerAccessPatch(second.disabled_providers, "anthropic", true)).toEqual({
    disabled_providers: [...before, "google"],
  })
  expect(before).toHaveLength(23)
})

test("disabling is idempotent and enabling the last provider explicitly clears the list", () => {
  const first = providerAccessPatch(undefined, "google", false)
  expect(providerAccessPatch(first.disabled_providers, "google", false)).toEqual(first)
  expect(providerAccessPatch(first.disabled_providers, "google", true)).toEqual({ disabled_providers: [] })
})
