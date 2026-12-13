import type { PermissionV1 } from "@trapgaint-ai/core/v1/permission"
import type { RuntimeFlags } from "@/effect/runtime-flags"
import { Permission } from "@/permission"

/**
 * Tracks which deferred tools a session has fetched schemas for.
 *
 * With on-demand loading, MCP tools are kept out of the
 * request until the model asks for them through `tool_search`. A large MCP
 * catalog otherwise spends thousands of prompt tokens per step on schemas the
 * turn never touches. Activation is per session and lives only in memory: a
 * restart simply means the model searches again.
 */

// Count the full allowed catalog, including activated tools. Counting only those still
// pending would unexpectedly send every schema once a session crosses the threshold.
export function shouldDefer(
  flags: RuntimeFlags.Info,
  visible: Record<string, unknown>,
  ruleset: PermissionV1.Ruleset,
  enabled?: Record<string, boolean>,
) {
  if (
    flags.experimentalCodeMode ||
    enabled?.tool_search === false ||
    Permission.disabled(["tool_search"], ruleset).size
  )
    return false
  if (flags.experimentalDeferredTools) return true
  if (!flags.autoDeferTools || (flags.client !== "mobile" && flags.client !== "desktop")) return false
  return Object.keys(visible).filter((name) => enabled?.[name] !== false).length > (flags.client === "mobile" ? 12 : 32)
}

const SESSION_LIMIT = 256
const activated = new Map<string, Set<string>>()

function bucket(sessionID: string) {
  const existing = activated.get(sessionID)
  if (existing) {
    // Refresh insertion order so the eviction below drops cold sessions first.
    activated.delete(sessionID)
    activated.set(sessionID, existing)
    return existing
  }
  const created = new Set<string>()
  activated.set(sessionID, created)
  while (activated.size > SESSION_LIMIT) {
    const oldest = activated.keys().next()
    if (oldest.done) break
    activated.delete(oldest.value)
  }
  return created
}

export function activate(sessionID: string, names: Iterable<string>) {
  const set = bucket(sessionID)
  const added: string[] = []
  for (const name of names) {
    if (set.has(name)) continue
    set.add(name)
    added.push(name)
  }
  return added
}

export function isActivated(sessionID: string, name: string) {
  return activated.get(sessionID)?.has(name) ?? false
}

export function list(sessionID: string) {
  return [...(activated.get(sessionID) ?? [])]
}

export function reset(sessionID?: string) {
  if (sessionID === undefined) activated.clear()
  else activated.delete(sessionID)
}

export * as DeferredTools from "./deferred"
