import {
  body,
  cookie,
  day,
  Failure,
  hash,
  json,
  limit,
  minute,
  random,
  session,
  type Services,
} from "./shared";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export async function device(s: Services, request: Request, action: string) {
  const db = s.env.DB;
  const input = await body(request);
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  if (action === "start") {
    await limit(s, "device:" + ip, 30, 10 * minute);
    const key = random();
    const code = Array.from(crypto.getRandomValues(new Uint8Array(8)), (v) => alphabet[v % 32]).join("");
    await db
      .prepare("INSERT INTO device_logins(hash,code,expires) VALUES(?,?,?)")
      .bind(await hash(key), code, s.now + 10 * minute)
      .run();
    return json({ device_code: key, user_code: code, expires_in: 600, interval: 3 });
  }
  if (action === "approve" || action === "deny") {
    const user = await session(s, request, "browser");
    if (typeof input.code !== "string" || !/^[A-HJ-NP-Z2-9]{8}$/.test(input.code))
      throw new Failure(400, "device_expired");
    await limit(s, "approve:" + user.account_id, 12, 10 * minute);
    const result =
      action === "approve"
        ? await db
            .prepare(
              "UPDATE device_logins SET account_id=? WHERE code=? AND account_id IS NULL AND expires>?",
            )
            .bind(user.account_id, input.code, s.now)
            .run()
        : await db
            .prepare("DELETE FROM device_logins WHERE code=? AND account_id IS NULL AND expires>?")
            .bind(input.code, s.now)
            .run();
    if (result.meta.changes !== 1) throw new Failure(410, "device_expired");
    return json({ approved: action === "approve" });
  }
  if (action !== "token" || typeof input.device_code !== "string" || !/^[\w-]{43}$/.test(input.device_code))
    throw new Failure(400, "invalid");
  const digest = await hash(input.device_code);
  const login = await db
    .prepare("SELECT account_id FROM device_logins WHERE hash=? AND expires>?")
    .bind(digest, s.now)
    .first<{ account_id: string | null }>();
  if (!login) throw new Failure(410, "device_expired");
  if (!login.account_id) return json({ status: "pending" }, 202);
  const key = "tg_" + random();
  const result = await db.batch([
    db
      .prepare(
        `INSERT INTO sessions(hash,kind,account_id,expires) SELECT ?,'device',account_id,? FROM device_logins
        WHERE hash=? AND account_id IS NOT NULL AND expires>?`,
      )
      .bind(await hash(key), s.now + 30 * day, digest, s.now),
    db.prepare("DELETE FROM device_logins WHERE hash=?").bind(digest),
  ]);
  if (result[0].meta.changes !== 1) throw new Failure(410, "device_expired");
  return json({ access_token: key, expires_in: 30 * 86400 });
}

export async function logout(s: Services, request: Request, all: boolean) {
  const user = await session(s, request, request.headers.has("authorization") ? "device" : "browser");
  if (all) {
    if (user.kind !== "browser") throw new Failure(403, "forbidden");
    await s.env.DB.batch([
      s.env.DB.prepare("DELETE FROM sessions WHERE account_id=?").bind(user.account_id),
      s.env.DB.prepare("DELETE FROM device_logins WHERE account_id=?").bind(user.account_id),
    ]);
  } else {
    await s.env.DB.prepare("DELETE FROM sessions WHERE hash=?").bind(user.hash).run();
  }
  return json(
    { signedOut: true },
    200,
    user.kind === "browser" ? { "Set-Cookie": cookie(s.origin, "session", "", 0) } : undefined,
  );
}

export async function cleanUp(s: Services) {
  const db = s.env.DB;
  await db.batch([
    ...["attempts", "email_challenges", "oauth_states", "device_logins", "sessions"].map((table) =>
      db.prepare(`DELETE FROM ${table} WHERE expires<=?`).bind(s.now),
    ),
    db.prepare("DELETE FROM requests WHERE created_at<?").bind(s.now - 31 * day),
  ]);
}
