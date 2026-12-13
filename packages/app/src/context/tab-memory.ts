import { createRoot, createSignal, type Owner } from "solid-js"

type Entry = {
  value: unknown
  dispose: VoidFunction
}

export type TabMemoryState = Map<string, Entry>

export function createTabMemory(owner: Owner | null) {
  const entries = new Map<string, TabMemoryState>()
  const [revision, setRevision] = createSignal(0)

  const remove = (key: string) => {
    const state = entries.get(key)
    if (!state) return
    for (const entry of state.values()) entry.dispose()
    entries.delete(key)
  }

  return {
    get<T>(key: string, name: string) {
      revision()
      return entries.get(key)?.get(name)?.value as T | undefined
    },
    ensure<T>(key: string, name: string, init: () => T) {
      revision()
      const state = entries.get(key) ?? new Map<string, Entry>()
      if (!entries.has(key)) entries.set(key, state)
      const existing = state.get(name)
      if (existing) return existing.value as T
      const entry = createRoot((dispose) => ({ value: init(), dispose }), owner)
      state.set(name, entry)
      return entry.value
    },
    take(key: string) {
      const state = entries.get(key)
      entries.delete(key)
      return state
    },
    adopt(key: string, state: TabMemoryState | undefined) {
      if (!state) return
      for (const [name, entry] of entries.get(key) ?? []) {
        if (state.has(name)) {
          entry.dispose()
          continue
        }
        state.set(name, entry)
      }
      entries.set(key, state)
      // An already-selected session may exist in both panes. Rebind its consumers to the incoming prompt.
      setRevision((value) => value + 1)
    },
    remove,
    dispose() {
      for (const key of entries.keys()) remove(key)
    },
  }
}
