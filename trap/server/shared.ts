import type { D1Database } from "@cloudflare/workers-types";

export type Env = {
  DB: D1Database;
  SITE_ORIGIN?: string;
  IDENTITY_PEPPER: string;
  BILLIONMAIL_ORIGIN?: string;
  BILLIONMAIL_OTP_KEY?: string;
  BILLIONMAIL_PROMO_KEY?: string;
  CAMPAIGN_ADMIN_KEY?: string;
  PULSE_GATEWAY_KEY: string;
};

export type Services = {
  env: Env;
  now: number;
  origin: string;
  send: typeof fetch;
  waitUntil: (task: Promise<unknown>) => void;
};
export type Session = {
  hash: string;
  kind: "device" | "browser";
  account_id: string;
  email: string;
};
export const minute = 60_000;
export const day = 1440 * minute;
export const model = "gpt-6.3-astra";
export const allowance = 10_000_000;
const encoder = new TextEncoder();

export class Failure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
export function random(size = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(size)));
}
function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}
export async function hash(value: string) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));
}
// Keep raw identifiers such as IP addresses out of the rate-limit table.
export async function privateID(env: Env, value: string) {
  if (!env.IDENTITY_PEPPER || env.IDENTITY_PEPPER.length < 32) throw new Failure(503, "configuration");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(env.IDENTITY_PEPPER),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value))));
}
function cookieName(origin: string, key: string) {
  return (origin.startsWith("https:") ? "__Host-" : "") + "tg_" + key;
}
export function cookie(origin: string, key: string, value: string, ttl: number) {
  return `${cookieName(origin, key)}=${value}; Path=/; Max-Age=${Math.floor(ttl / 1000)}; HttpOnly; SameSite=Lax${origin.startsWith("https:") ? "; Secure" : ""}`;
}
export function readCookie(request: Request, origin: string, key: string) {
  const prefix = cookieName(origin, key) + "=";
  return request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}

export async function session(s: Services, request: Request, kind: Session["kind"]) {
  const token =
    kind === "device"
      ? request.headers.get("authorization")?.match(/^Bearer (tg_[\w-]{43})$/i)?.[1]
      : readCookie(request, s.origin, "session");
  if (!token || token.length > 60) throw new Failure(401, "signed_out");
  // Legacy pending sessions do not have an account and cannot authorize any request.
  const row = await s.env.DB.prepare(
    `SELECT s.hash,s.kind,s.account_id,a.email FROM sessions s JOIN accounts a ON s.account_id=a.id
     WHERE s.hash=? AND s.kind=? AND s.expires>?`,
  )
    .bind(await hash(token), kind, s.now)
    .first<Session>();
  if (!row) throw new Failure(401, "signed_out");
  return row;
}
export async function limit(s: Services, scope: string, max: number, ttl: number) {
  const result = await s.env.DB.prepare(
    `INSERT INTO attempts(scope,count,expires) VALUES(?,1,?)
    ON CONFLICT(scope) DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,
    expires=CASE WHEN expires<=? THEN excluded.expires ELSE expires END WHERE expires<=? OR count<? RETURNING count`,
  )
    .bind(await privateID(s.env, "rate:" + scope), s.now + ttl, s.now, s.now, s.now, max)
    .first();
  if (!result) throw new Failure(429, "too_many");
}
export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export async function body(request: Request, maximum = 4096) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json") || !request.body)
    throw new Failure(400, "invalid");
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    size += next.value.byteLength;
    if (size > maximum) {
      await reader.cancel();
      throw new Failure(413, "too_large");
    }
    text += decoder.decode(next.value, { stream: true });
  }
  const result: unknown = await Promise.resolve(text + decoder.decode())
    .then((raw) => JSON.parse(raw))
    .catch(() => null);
  if (!record(result)) throw new Failure(400, "invalid");
  return result;
}
export function json(data: unknown, status = 200, headers?: HeadersInit) {
  return Response.json(data, { status, headers });
}
