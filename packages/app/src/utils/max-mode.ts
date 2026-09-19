const STORAGE_KEY = "trapgaint_max_mode"

export function maxModeEnabled(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage) {
  return storage?.getItem(STORAGE_KEY) === "true"
}

export function setMaxModeEnabled(
  enabled: boolean,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage,
) {
  storage?.setItem(STORAGE_KEY, String(enabled))
}
