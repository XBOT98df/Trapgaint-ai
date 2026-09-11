/** Capacitor Preferences is one flat key/value space per app, while the UI asks the platform for
 *  named stores ("default.dat", "trapgaint.global.dat", ...) the way Electron gives it separate
 *  files. Namespacing the keys is what bridges the two.
 *
 *  The store name is percent-encoded so a name containing the separator cannot reach into another
 *  store's keys.
 *
 *  This file deliberately imports nothing, so the mapping is testable without a WebView. */
const SEPARATOR = "/"
const ROOT = "trapgaint"

export function storagePrefix(store: string) {
  return `${ROOT}${SEPARATOR}${encodeURIComponent(store)}${SEPARATOR}`
}

export function scopedKey(store: string, key: string) {
  return storagePrefix(store) + key
}

/** The keys of one store, in the order Preferences reported them, with the namespace stripped. */
export function keysInStore(store: string, all: readonly string[]) {
  const prefix = storagePrefix(store)
  return all.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length))
}
