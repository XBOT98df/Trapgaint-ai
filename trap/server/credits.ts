import { allowance, day, Failure, json, model, record, session, type Services } from "./shared";

// Pulse credit rates, in millionths of a dollar per token. Round at the end of each request.
export const rates = { input: 8, cached: 0.4, output: 40 };
export async function usage(s: Services, request: Request) {
  const user = await session(s, request, request.headers.has("authorization") ? "device" : "browser");
  const date = new Date(s.now).toISOString().slice(0, 10);
  const id = user.account_id;
  const list = await s.env.DB.prepare(
    `SELECT day,
      SUM(CASE WHEN status IN ('pending','unconfirmed') THEN micros ELSE 0 END) AS held,
      SUM(CASE WHEN status IN ('completed','incomplete') THEN micros ELSE 0 END) AS used,
      SUM(input_tokens) AS input, SUM(cached_tokens) AS cached, SUM(output_tokens) AS output,
      SUM(CASE WHEN status IN ('completed','incomplete') THEN 1 ELSE 0 END) AS requests
      FROM requests WHERE account_id=? AND day>=? GROUP BY day ORDER BY day DESC`,
  )
    .bind(id, new Date(s.now - 6 * day).toISOString().slice(0, 10))
    .all<{
      day: string;
      held: number;
      used: number;
      input: number;
      cached: number;
      output: number;
      requests: number;
    }>();
  const empty = { held: 0, used: 0, input: 0, cached: 0, output: 0, requests: 0 };
  const today = list.results.find((row) => row.day === date) ?? { ...empty, day: date };
  return json({
    verified: true,
    subscribed:
      user.kind === "browser" &&
      !!(await s.env.DB.prepare("SELECT 1 FROM subscriptions WHERE account_id=? AND unsubscribed_at IS NULL")
        .bind(id)
        .first()),
    email: user.email,
    model,
    allowance,
    rates,
    ...today,
    remaining: allowance - today.used - today.held,
    resetsAt: Math.floor(s.now / day) * day + day,
    history: list.results,
  });
}

type Bill = { input: number; cached: number; output: number; micros: number };
export function charge(usage: unknown): Bill | undefined {
  if (!record(usage)) return;
  const input = usage.input_tokens;
  const output = usage.output_tokens;
  const cached = record(usage.input_tokens_details) ? (usage.input_tokens_details.cached_tokens ?? 0) : 0;
  if (
    typeof input !== "number" ||
    typeof output !== "number" ||
    typeof cached !== "number" ||
    ![input, output, cached].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 2_000_000) ||
    cached > input ||
    input + output === 0
  )
    return;
  return {
    input,
    cached,
    output,
    micros: (input - cached) * rates.input + Math.ceil(cached * rates.cached) + output * rates.output,
  };
}

export async function reserve(s: Services, account: string, inputBound: number, maxOutput: number) {
  const date = new Date(s.now).toISOString().slice(0, 10);
  const id = crypto.randomUUID();
  const input = inputBound * rates.input;
  // Read the balance and reserve in the same database statement, even for parallel tools on different machines.
  const hold = await s.env.DB.prepare(
    `INSERT INTO requests(id,account_id,day,created_at,status,micros)
    SELECT ?,?,?,?,'pending',MIN(?, balance) FROM (
      SELECT ?-COALESCE(SUM(micros),0) AS balance FROM requests WHERE account_id=? AND day=?
    ) WHERE balance>=? RETURNING micros`,
  )
    .bind(
      id,
      account,
      date,
      s.now,
      input + maxOutput * rates.output,
      allowance,
      account,
      date,
      input + 16 * rates.output,
    )
    .first<{ micros: number }>();
  if (!hold) throw new Failure(402, "credit_limit");
  return {
    maxOutput: Math.floor((hold.micros - input) / rates.output),
    async settle(status: "completed" | "incomplete" | "rejected" | "unconfirmed", summary?: unknown) {
      const bill = status === "completed" || status === "incomplete" ? charge(summary) : undefined;
      const state = status === "rejected" || bill ? status : "unconfirmed";
      const cost = state === "rejected" ? 0 : Math.min(hold.micros, bill?.micros ?? hold.micros);
      await s.env.DB.prepare(
        `UPDATE requests SET status=?,micros=?,input_tokens=?,cached_tokens=?,output_tokens=?
        WHERE id=? AND status='pending'`,
      )
        .bind(state, cost, bill?.input ?? 0, bill?.cached ?? 0, bill?.output ?? 0, id)
        .run();
    },
  };
}
