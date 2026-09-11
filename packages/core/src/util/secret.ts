/**
 * Best-effort redaction of credentials from strings that get surfaced back to
 * the user: tool call titles, command previews, permission prompts, log lines.
 *
 * This is a display-side filter only. It must never be applied to text that is
 * handed to the model or written to a file the model reads back, because the
 * substitution is lossy and would silently corrupt real content.
 *
 * The patterns are intentionally conservative: each one either anchors on a
 * well-known credential prefix or requires an explicit `key = value` shape, so
 * ordinary prose survives untouched.
 */

export const REDACTED = "[REDACTED]"

/**
 * Ordered because earlier rules subsume later ones. `Bearer <token>` has to run
 * before the bare-prefix rules so the whole header value collapses into a single
 * marker instead of leaving the `Bearer` keyword attached to a partial match.
 */
const PATTERNS: [RegExp, string][] = [
  // PEM private key blocks, including the armor, over multiple lines.
  [/-----BEGIN[A-Z ]*PRIVATE KEY-----[\s\S]*?-----END[A-Z ]*PRIVATE KEY-----/g, REDACTED],
  // Authorization headers. Tabs and spaces only: a newline means the value
  // belongs to a different line and is not part of the header.
  [/(?:\bBearer)[ \t]+[A-Za-z0-9._~+/-]{16,}=*/gi, `Bearer ${REDACTED}`],
  // OpenAI/Anthropic style keys. `-` and `_` are in the class so segmented keys
  // such as `sk-ant-api03-…` collapse whole rather than leaving a tail behind.
  [/\bsk-[A-Za-z0-9_-]{20,}/g, REDACTED],
  // GitHub personal access, OAuth, app and refresh tokens.
  [/\bgh[pousr]_[A-Za-z0-9]{16,}/g, REDACTED],
  [/\bgithub_pat_[A-Za-z0-9_]{22,}/g, REDACTED],
  // AWS access key ids. The matching secret key has no distinguishing shape, so
  // it is only caught by the assignment rule below.
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  // Google API keys.
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, REDACTED],
  // Slack bot/user/app tokens.
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, REDACTED],
  // JWTs: three base64url segments, header first.
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, REDACTED],
  // Credential-bearing CLI flags, which separate name from value with spaces
  // rather than `=`. Restricted to flag form on purpose: matching a bare
  // `secret <word>` would swallow ordinary prose. `(?!-)` keeps a following flag
  // from being mistaken for the value.
  [
    /(-{1,2}(?:api[_-]?key|auth[_-]?token|access[_-]?token|token|secret|password|passwd|credentials?)\b)([ \t]+)(?!-)\S{8,}/gi,
    `$1$2${REDACTED}`,
  ],
  // `API_KEY=…`, `"token": "…"`, `--password=…` and friends. The leading group is
  // the character before the name, matched rather than looked behind because
  // lookbehind is still missing from Safari 16.0-16.3 and this module ships in the
  // web bundle. Capturing it also keeps the greedy prefix from starting mid-
  // identifier, so `TRAPGAINT_API_KEY` is matched as one name and reproduced
  // verbatim. The quote in the separator group is the *closing* quote of a
  // JSON-style key; the one after it opens the value. The value stops at shell and
  // list separators so a second assignment on the same line is still recognised;
  // no credential format in the wild contains one.
  [
    /(^|[^A-Za-z0-9_.])([A-Za-z0-9_.-]*(?:api[_-]?key|auth[_-]?token|access[_-]?token|token|secret|password|passwd|credentials?))(["']?\s*[:=]\s*)(["']?)[^\s"',;&]{8,}/gi,
    `$1$2$3$4${REDACTED}`,
  ],
]

/**
 * Replace anything that looks like a credential with {@link REDACTED}.
 *
 * Returns the input unchanged when nothing matches, so callers can use the
 * result directly without worrying about allocating on the common path.
 */
export function redact(input: string): string {
  if (!input) return input
  let result = input
  for (const [pattern, replacement] of PATTERNS) {
    result = result.replace(pattern, replacement)
  }
  return result
}

/** Whether {@link redact} would change `input`. */
export function detect(input: string): boolean {
  return redact(input) !== input
}
