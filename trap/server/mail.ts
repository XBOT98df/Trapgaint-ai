import { body, Failure, hash, json, random, record, session, type Env, type Services } from "./shared";

type Kind = "otp" | "promo";
export function mailReady(env: Env, kind: Kind) {
  const origin = env.BILLIONMAIL_ORIGIN;
  if (!origin || !URL.canParse(origin) || !origin.startsWith("https://") || new URL(origin).origin !== origin)
    return false;
  const otp = env.BILLIONMAIL_OTP_KEY?.trim();
  const promo = env.BILLIONMAIL_PROMO_KEY?.trim();
  if (otp && otp === promo) return false;
  return kind === "otp" ? !!otp : !!promo && (env.CAMPAIGN_ADMIN_KEY?.length ?? 0) >= 32;
}

export async function deliver(s: Services, kind: Kind, recipient: string, attribs: Record<string, string>) {
  if (!mailReady(s.env, kind)) return false;
  const key = kind === "otp" ? s.env.BILLIONMAIL_OTP_KEY : s.env.BILLIONMAIL_PROMO_KEY;
  const response = await s
    .send(s.env.BILLIONMAIL_ORIGIN + "/api/batch_mail/api/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": key!.trim() },
      body: JSON.stringify({ addresser: "pulse@trapgaint.bond", recipient, attribs }),
      redirect: "error",
      signal: AbortSignal.timeout(9000),
    })
    .catch(() => undefined);
  if (!response?.ok) return false;
  const result: unknown = await response.json().catch(() => null);
  return record(result) && result.success === true && result.code === 0;
}

export async function subscription(s: Services, request: Request) {
  const user = await session(s, request, "browser");
  const input = await body(request);
  if (typeof input.subscribed !== "boolean") throw new Failure(400, "invalid");
  if (input.subscribed) {
    await s.env.DB.prepare(
      `INSERT INTO subscriptions(account_id,token,subscribed_at) VALUES(?,?,?)
      ON CONFLICT(account_id) DO UPDATE SET token=excluded.token,subscribed_at=excluded.subscribed_at,
      unsubscribed_at=NULL WHERE subscriptions.unsubscribed_at IS NOT NULL`,
    )
      .bind(user.account_id, random(), s.now)
      .run();
  } else {
    await s.env.DB.prepare(
      "UPDATE subscriptions SET unsubscribed_at=? WHERE account_id=? AND unsubscribed_at IS NULL",
    )
      .bind(s.now, user.account_id)
      .run();
  }
  return json({ subscribed: input.subscribed });
}

export async function unsubscribe(s: Services, request: Request, url: URL) {
  const token = url.searchParams.get("token");
  if (!token || !/^[\w-]{43}$/.test(token)) throw new Failure(400, "invalid");
  const post = request.method === "POST";
  if (post)
    await s.env.DB.prepare(
      "UPDATE subscriptions SET unsubscribed_at=? WHERE token=? AND unsubscribed_at IS NULL",
    )
      .bind(s.now, token)
      .run();
  const content = post
    ? "You’re unsubscribed from TrapGaint promotions."
    : '<form method="post"><button>Unsubscribe from TrapGaint promotions</button></form>';
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TrapGaint email preferences</title><main><h1>TrapGaint</h1>${content}<p>Sign-in codes will still work.</p></main></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "default-src 'none'; form-action 'self'; frame-ancestors 'none'",
      },
    },
  );
}

// The admin API has no recipient or sender field. Only verified subscribers are eligible.
export async function campaign(s: Services, request: Request) {
  const key = s.env.CAMPAIGN_ADMIN_KEY;
  if (
    !key ||
    key.length < 32 ||
    (await hash(request.headers.get("authorization") ?? "")) !== (await hash("Bearer " + key))
  )
    throw new Failure(403, "forbidden");
  const data = await body(request, 16000);
  const db = s.env.DB;
  if (typeof data.id !== "string" || !/^[a-z0-9_-]{1,80}$/.test(data.id)) throw new Failure(400, "invalid");
  if (data.action === "status") {
    const counts = await db
      .prepare("SELECT status,count(*) AS total FROM campaign_recipients WHERE campaign_id=? GROUP BY status")
      .bind(data.id)
      .all();
    return json(counts.results);
  }
  if (data.action === "preview") {
    const audience = await db
      .prepare("SELECT count(*) AS total FROM subscriptions WHERE unsubscribed_at IS NULL")
      .first();
    return json(audience);
  }
  if (
    data.action !== "send" ||
    typeof data.headline !== "string" ||
    !data.headline.trim() ||
    data.headline.length > 120 ||
    typeof data.message !== "string" ||
    !data.message.trim() ||
    data.message.length > 3000 ||
    /[<>\r\n]/.test(data.headline) ||
    /[<>]/.test(data.message)
  )
    throw new Failure(400, "invalid");
  if (!mailReady(s.env, "promo")) throw new Failure(503, "mail_unavailable");
  const results = await db.batch([
    db
      .prepare("INSERT OR IGNORE INTO campaigns VALUES(?,?,?,?)")
      .bind(data.id, data.headline, data.message, s.now),
    db
      .prepare(
        `INSERT INTO campaign_recipients(campaign_id,account_id,token,status)
      SELECT ?,account_id,token,'queued' FROM subscriptions WHERE unsubscribed_at IS NULL AND changes()=1`,
      )
      .bind(data.id),
  ]);
  if (!results[0].meta.changes) throw new Failure(409, "campaign_exists");
  return json({ queued: results[1].meta.changes }, 202);
}

// One message per claim. Ambiguous deliveries stay unconfirmed to avoid duplicate mail.
export async function dispatch(s: Services) {
  if (!mailReady(s.env, "promo")) return;
  const db = s.env.DB;
  const job = await db
    .prepare(
      `UPDATE campaign_recipients SET status='sending' WHERE rowid=(
    SELECT rowid FROM campaign_recipients WHERE status='queued' ORDER BY rowid LIMIT 1)
    RETURNING campaign_id,account_id,token`,
    )
    .first<{ campaign_id: string; account_id: string; token: string }>();
  if (!job) return;
  const recipient = await db
    .prepare(
      `SELECT email,headline,message FROM subscriptions JOIN accounts ON accounts.id=account_id
    JOIN campaigns ON campaigns.id=? WHERE account_id=? AND token=? AND unsubscribed_at IS NULL`,
    )
    .bind(job.campaign_id, job.account_id, job.token)
    .first<{ email: string; headline: string; message: string }>();
  const accepted =
    recipient &&
    (await deliver(s, "promo", recipient.email, {
      headline: recipient.headline,
      message: recipient.message,
      unsubscribe: s.origin + "/api/mail/unsubscribe?token=" + job.token,
    }));
  await db
    .prepare("UPDATE campaign_recipients SET status=? WHERE campaign_id=? AND account_id=?")
    .bind(!recipient ? "skipped" : accepted ? "accepted" : "unconfirmed", job.campaign_id, job.account_id)
    .run();
}
