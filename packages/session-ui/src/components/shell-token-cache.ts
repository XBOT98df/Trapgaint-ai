import type { MarkdownToken } from "./markdown-worker-protocol"

/* Highlighted command lines survive the card being rebuilt. The worker answers a
   frame or two after mount, so a fresh ShellCode paints its command as plain text
   first and swaps to coloured tokens afterwards — invisible on the initial fill,
   a flash on every rebuild of a card the reader is already looking at (a lone tool
   row promoted into a context group mid-run does exactly that). The tokens for a
   given command never change, so the second render can start from the first one's
   answer. */
const cache = new Map<string, MarkdownToken[]>()
export const SHELL_TOKEN_CACHE_LIMIT = 200

export function shellTokenKey(code: string, language: string) {
  return `${language}\n${code}`
}

export function readShellTokens(code: string, language: string) {
  return cache.get(shellTokenKey(code, language))
}

export function writeShellTokens(code: string, language: string, tokens: MarkdownToken[]) {
  if (tokens.length === 0) return
  const key = shellTokenKey(code, language)
  cache.delete(key)
  cache.set(key, tokens)
  // Oldest first, so the commands still on screen are the ones that stay.
  if (cache.size > SHELL_TOKEN_CACHE_LIMIT) cache.delete(cache.keys().next().value!)
}

export function clearShellTokens() {
  cache.clear()
}
