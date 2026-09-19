/**
 * Tracks which deferred tools a session has fetched schemas for.
 *
 * With `TRAPGAINT_EXPERIMENTAL_DEFERRED_TOOLS` on, MCP tools are kept out of the
 * request until the model asks for them through `tool_search`. A large MCP
 * catalog otherwise spends thousands of prompt tokens per step on schemas the
 * turn never touches. Activation is per session and lives only in memory: a
 * restart simply means the model searches again.
 */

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
