import { dispatch, mailReady } from "../server/mail";
import { handle } from "../server/api";
import { random } from "../server/shared";
import { database } from "./database.mjs";

const origin = process.env.SITE_ORIGIN || "https://trapgaint-otp.go.altare.global";
const url = new URL(origin);
const local = url.protocol === "http:" && url.hostname === "127.0.0.1";
if (origin !== url.origin || (!local && url.protocol !== "https:")) throw new Error("Invalid SITE_ORIGIN");
process.umask(0o077);
const db = database("pulse.sqlite");
db.sql.exec("CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
db.sql.query("INSERT OR IGNORE INTO settings VALUES('pepper',?)").run(random());
const env = {
  ...process.env,
  DB: db.DB,
  IDENTITY_PEPPER:
    process.env.IDENTITY_PEPPER || db.sql.query("SELECT value FROM settings WHERE name='pepper'").get().value,
};
if (env.IDENTITY_PEPPER.length < 32) throw new Error("IDENTITY_PEPPER must be at least 32 characters");
const otp = mailReady(env, "otp");
const promotions = mailReady(env, "promo");
if (promotions) {
  db.sql.exec("UPDATE campaign_recipients SET status='unconfirmed' WHERE status='sending'");
  const pump = async () => {
    await dispatch({ env, origin, now: Date.now(), send: fetch }).catch(() =>
      console.error("Campaign processing failed"),
    );
    setTimeout(pump, 1000);
  };
  void pump();
}
const html = `<!doctype html><html class="dark" lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>TrapGaint Account</title><link rel="stylesheet" href="/account.css"><script defer src="/account.js"></script>
</head><body><main id="app" data-mail="${otp ? "ready" : "unavailable"}"><noscript>Enable JavaScript to sign in to TrapGaint.</noscript></main></body></html>`;
const assets = new Map([
  ["/login", [html, "text/html"]],
  ["/account", [html, "text/html"]],
  ["/account.js", [ACCOUNT_SCRIPT, "text/javascript"]],
  ["/account.css", [ACCOUNT_STYLES, "text/css"]],
]);
const server = Bun.serve({
  hostname: local ? "127.0.0.1" : "0.0.0.0",
  port: Number(process.env.SERVER_PORT || process.env.PORT || 30514),
  maxRequestBodySize: 8 * 1024 * 1024,
  idleTimeout: 120,
  development: false,
  fetch(request, server) {
    const { pathname, search } = new URL(request.url);
    if (pathname === "/healthz" || pathname === "/readyz") {
      const ready = otp && promotions;
      return Response.json(
        { service: "trapgaint-email", otp, promotions, ready },
        {
          status: pathname === "/readyz" && !ready ? 503 : 200,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
    // Altare rewrites Host to its upstream address. Pin all public URLs to SITE_ORIGIN.
    if (local && request.headers.get("host") !== url.host) return new Response(null, { status: 403 });
    if (pathname.startsWith("/api/")) {
      // Only use the configured public origin behind TLS termination. Ignore forwarded identity headers.
      const api = new Request(origin + pathname + search, request);
      api.headers.set("cf-connecting-ip", server.requestIP(request)?.address ?? "proxy");
      return handle(
        {
          env,
          origin,
          now: Date.now(),
          send: fetch,
          waitUntil: (task) => task.catch(() => console.error("Pulse cleanup failed")),
        },
        api,
      );
    }
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    const asset = assets.get(pathname);
    if (asset)
      return new Response(asset[0], {
        headers: {
          "Content-Type": asset[1] + "; charset=utf-8",
          "Content-Security-Policy":
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          "Referrer-Policy": "no-referrer",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    if (["/", "/pricing", "/terms", "/privacy", "/download"].includes(pathname))
      return Response.redirect("https://trapgaint.bond" + pathname, 302);
    return new Response("Not found", { status: 404 });
  },
  error() {
    return new Response("Service unavailable", { status: 503 });
  },
});
console.log("TrapGaint email OTP and campaigns listening on port " + server.port);
