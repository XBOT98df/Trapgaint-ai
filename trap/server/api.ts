import { usage } from "./credits";
import { cleanUp, device, logout } from "./device";
import { generate } from "./generation";
import { emailLogin } from "./identity";
import { campaign, subscription, unsubscribe } from "./mail";
import { Failure, json, model, session, type Services } from "./shared";

const messages: Record<string, string> = {
  credit_limit: "Insufficient Pulse credit for this request. Try a shorter chat or wait until 00:00 UTC.",
  signed_out: "Sign in to TrapGaint Pulse again to continue.",
  generation_failed: "Pulse couldn’t finish this request. Please try again.",
  unsupported_request: "Pulse doesn’t support this request format.",
  unsupported_tool: "Use a local function tool with Pulse.",
  too_large: "This request is too large. Shorten the chat or remove attachments.",
  configuration: "TrapGaint Pulse isn’t configured on this server.",
};

async function route(s: Services, request: Request, url: URL) {
  if (!s.env.DB || !s.env.IDENTITY_PEPPER || s.env.IDENTITY_PEPPER.length < 32)
    throw new Failure(503, "configuration");
  const path = url.pathname;
  if (path === "/api/mail/unsubscribe" && ["GET", "POST"].includes(request.method))
    return unsubscribe(s, request, url);
  if (request.method === "GET") {
    if (path === "/api/account") return usage(s, request);
    if (path === "/api/pulse/v1/models") {
      await session(s, request, "device");
      return json({ object: "list", data: [{ id: model, object: "model", owned_by: "TrapGaint" }] });
    }
    throw new Failure(404, "unknown_route");
  }
  if (request.method !== "POST") throw new Failure(405, "invalid");
  if (path === "/api/mail/campaign") return campaign(s, request);
  if (path === "/api/pulse/v1/responses") return generate(s, request);
  const action = path.match(/^\/api\/device\/(start|token|approve|deny)$/)?.[1];
  if (action === "start" || action === "token") return device(s, request, action);
  if (path === "/api/logout" && request.headers.has("authorization")) return logout(s, request, false);
  if (
    request.headers.get("origin") !== s.origin ||
    request.headers.get("content-type")?.split(";")[0].trim() !== "application/json"
  )
    throw new Failure(403, "forbidden");
  if (path === "/api/email/send") return emailLogin(s, request, "send");
  if (path === "/api/email/check") return emailLogin(s, request, "check");
  if (path === "/api/mail/subscription") return subscription(s, request);
  if (action) return device(s, request, action);
  if (path === "/api/logout" || path === "/api/logout/all") return logout(s, request, path.endsWith("/all"));
  throw new Failure(404, "unknown_route");
}

export async function handle(s: Services, request: Request) {
  const url = new URL(request.url);
  if (url.origin !== s.origin) return json({ error: "forbidden" }, 403);
  const response = await route(s, request, url).catch((cause: unknown) => {
    const error = cause instanceof Failure ? cause : new Failure(500, "unavailable");
    return json(
      {
        error: {
          code: error.code,
          message: messages[error.code] ?? "TrapGaint couldn’t complete this request.",
        },
      },
      error.status,
    );
  });
  if (s.env.DB && Math.random() < 0.01) s.waitUntil(cleanUp(s));
  response.headers.set("Cache-Control", "private, no-store, no-transform");
  response.headers.set("Referrer-Policy", "no-referrer");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  return response;
}
