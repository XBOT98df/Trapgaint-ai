import {
  body,
  cookie,
  day,
  Failure,
  hash,
  json,
  limit,
  minute,
  privateID,
  random,
  readCookie,
  type Services,
} from "./shared";
import { deliver, mailReady } from "./mail";

export function emailAddress(value: unknown) {
  const failure = new Failure(400, "invalid_email");
  if (typeof value !== "string" || value.length > 254 || !/^[!-~]+$/.test(value)) throw failure;
  const [user, domain] = value.toLowerCase().split("@");
  if (
    !domain ||
    value.lastIndexOf("@") !== user.length ||
    user.length > 64 ||
    !/^[a-z0-9!#$%&'*+/=?^_{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_{|}~-]+)*$/.test(user) ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(domain)
  )
    throw failure;
  if (domain !== "gmail.com" && domain !== "googlemail.com") return value.toLowerCase();
  const name = user.split("+")[0].replaceAll(".", "");
  if (!name) throw failure;
  return name + "@gmail.com";
}

export async function emailLogin(s: Services, request: Request, action: string) {
  const data = await body(request);
  const db = s.env.DB;
  if (action === "send") {
    const email = emailAddress(data.email);
    if (!mailReady(s.env, "otp")) throw new Failure(503, "mail_unavailable");
    await limit(s, "email:ip:" + (request.headers.get("cf-connecting-ip") ?? "local"), 60, 10 * minute);
    await limit(s, "email:cooldown:" + email, 1, minute);
    await limit(s, "email:hour:" + email, 5, 60 * minute);
    await limit(s, "email:day:" + email, 12, day);
    const key = random();
    const id = await hash(key);
    // Rejection sampling keeps all six-digit values equally likely.
    const sample = new Uint32Array(1);
    do crypto.getRandomValues(sample);
    while (sample[0] >= 4294000000);
    const code = String(sample[0] % 1000000).padStart(6, "0");
    const proof = await privateID(s.env, "login:" + id + ":" + code);
    await db
      .prepare("INSERT OR REPLACE INTO email_challenges(hash,email,proof,expires) VALUES(?,?,?,?)")
      .bind(id, email, proof, s.now + 5 * minute)
      .run();
    const accepted = await deliver(s, "otp", email, { code });
    if (!accepted) {
      await db.prepare("DELETE FROM email_challenges WHERE hash=?").bind(id).run();
      throw new Failure(503, "mail_unavailable");
    }
    const activated = await db.prepare("UPDATE email_challenges SET active=1 WHERE hash=?").bind(id).run();
    if (!activated.meta.changes) throw new Failure(409, "expired_code");
    return json({ sent: true, email, retryAfter: 60 }, 200, {
      "Set-Cookie": cookie(s.origin, "otp", key, 5 * minute),
    });
  }
  const key = readCookie(request, s.origin, "otp");
  if (!key || !/^[\w-]{43}$/.test(key)) throw new Failure(401, "expired_code");
  if (typeof data.code !== "string" || !/^\d{6}$/.test(data.code)) throw new Failure(400, "invalid_code");
  const id = await hash(key);
  const proof = await privateID(s.env, "login:" + id + ":" + data.code);
  const token = random();
  const digest = await hash(token);
  const previous = await hash(readCookie(request, s.origin, "session") ?? "");
  const valid = "hash=? AND proof=? AND expires>? AND attempts<5 AND active=1";
  // Consume the challenge and issue a session in the same transaction, even across parallel checks.
  const result = await db.batch([
    db
      .prepare(
        "UPDATE email_challenges SET attempts=attempts+1 WHERE hash=? AND proof<>? AND expires>? AND attempts<5 AND active=1",
      )
      .bind(id, proof, s.now),
    db
      .prepare(
        "INSERT OR IGNORE INTO accounts(id,email,created_at) SELECT ?,email,? FROM email_challenges WHERE " +
          valid,
      )
      .bind(crypto.randomUUID(), s.now, id, proof, s.now),
    db
      .prepare(
        "INSERT INTO sessions(hash,kind,account_id,expires) SELECT ?,'browser',id,? FROM accounts WHERE email IN (SELECT email FROM email_challenges WHERE " +
          valid +
          ")",
      )
      .bind(digest, s.now + 14 * day, id, proof, s.now),
    db.prepare("DELETE FROM email_challenges WHERE " + valid).bind(id, proof, s.now),
    db
      .prepare(
        "DELETE FROM sessions WHERE kind='browser' AND hash=? AND EXISTS(SELECT 1 FROM sessions WHERE hash=?)",
      )
      .bind(previous, digest),
  ]);
  if (result[0].meta.changes) throw new Failure(400, "invalid_code");
  if (!result[2].meta.changes) throw new Failure(401, "expired_code");
  const response = json({ verified: true });
  response.headers.append("Set-Cookie", cookie(s.origin, "otp", "", 0));
  response.headers.append("Set-Cookie", cookie(s.origin, "session", token, 14 * day));
  return response;
}
