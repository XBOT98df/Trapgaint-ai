import { createSignal } from "solid-js"

const [childSessionID, setChildSessionID] = createSignal<string | undefined>()

export function useChildSession() {
  return {
    childSessionID,
    setChildSessionID,
    open: (id: string) => setChildSessionID(id),
    close: () => setChildSessionID(undefined),
    opened: () => !!childSessionID(),
  }
}
