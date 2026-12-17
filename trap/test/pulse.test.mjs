import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { fixture } from "./pulse-fixture.mjs";
import { charge, reserve } from "../server/credits";
import { allowance, day, hash, model } from "../server/shared";

const path = "/api/pulse/v1/responses";
const prompt = { model, input: "Hello" };
const usage = async (c, token) => (await c.request("/api/account", undefined, token)).json();

test("device login must be approved, consumed once and revoked on sign-out", async () => {
  const f = await fixture();
  const c = await f.signedIn();
  const app = f.client();
  const start = await (await app.request("/api/device/start", {})).json();
  const poll = () => app.request("/api/device/token", { device_code: start.device_code });
  expect((await poll()).status).toBe(202);
  expect(
    (await c.request("/api/device/approve", { code: start.user_code }, {}, { origin: "https://other.test" }))
      .status,
  ).toBe(403);
  expect((await c.request("/api/device/approve", { code: start.user_code })).status).toBe(200);
  const results = await Promise.all([poll(), poll()]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
  const key = (await results.find((r) => r.ok).json()).access_token;
  expect((await usage(app, key)).verified).toBe(true);
  expect((await app.request("/api/logout", {}, key)).status).toBe(200);
  expect((await app.request(path, prompt, key)).status).toBe(401);
  const second = await c.device();
  await c.request("/api/logout/all", {});
  expect((await app.request(path, prompt, second)).status).toBe(401);
  expect((await c.request("/api/account")).status).toBe(401);
});

test("legacy pending sessions, social and phone sign-in are disabled", async () => {
  const f = await fixture();
  const c = f.client();
  c.jar.set("__Host-tg_session", "pending");
  f.sql
    .query(
      "INSERT INTO sessions(hash,kind,email,provider,subject,expires) VALUES(?,'browser',?,'google','subject',?)",
    )
    .run(await hash("pending"), "prior@example.com", f.services.now + day);
  expect((await c.request("/api/account")).status).toBe(401);
  expect((await c.request("/api/device/approve", { code: "ABCD2345" })).status).toBe(401);
  for (const provider of ["github", "google", "discord"]) {
    expect((await c.request("/api/auth/" + provider)).status).toBe(404);
    expect((await c.request("/api/auth/" + provider + "/callback")).status).toBe(404);
  }
  for (const endpoint of ["phone/send", "phone/check"]) {
    expect((await c.request("/api/" + endpoint, {})).status).toBe(404);
  }
  expect(f.calls).toHaveLength(0);
});

test("browser credentials rotate on login, reject cross-site logout and expire after fourteen days", async () => {
  const f = await fixture();
  const c = await f.signedIn();
  const previous = f.client();
  c.jar.forEach((v, k) => previous.jar.set(k, v));
  f.services.now += 61000;
  await c.login();
  expect((await previous.request("/api/account")).status).toBe(401);
  expect((await c.request("/api/logout", {}, undefined, { origin: "https://other.test" })).status).toBe(403);
  f.services.now += 14 * day - 1;
  expect((await c.request("/api/account")).status).toBe(200);
  f.services.now++;
  expect((await c.request("/api/account")).status).toBe(401);
});

test("social migration preserves linked accounts, identities, sessions and usage", async () => {
  const db = new Database(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(await Bun.file(new URL("../migrations/0001_pulse.sql", import.meta.url)).text());
  db.exec(`
    INSERT INTO accounts VALUES('a','prior@example.com','phone-hash',0);
    INSERT INTO identities VALUES('google','subject','a');
    INSERT INTO sessions(hash,kind,account_id,expires) VALUES('h','browser','a',42);
    INSERT INTO device_logins VALUES('d','ABCD2345','a',42);
    INSERT INTO requests(id,account_id,day,created_at,status,micros) VALUES('r','a','2026-12-15',0,'completed',1048);
  `);
  const migration = await Bun.file(new URL("../migrations/0002_social_login.sql", import.meta.url)).text();
  db.transaction(() => db.exec(migration))();
  expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  expect(
    db
      .query(
        `SELECT a.email,a.phone_hash,i.subject,s.hash,d.code,r.micros FROM accounts a
    JOIN identities i ON i.account_id=a.id JOIN sessions s ON s.account_id=a.id
    JOIN device_logins d ON d.account_id=a.id JOIN requests r ON r.account_id=a.id`,
      )
      .all(),
  ).toEqual([
    {
      email: "prior@example.com",
      phone_hash: "phone-hash",
      subject: "subject",
      hash: "h",
      code: "ABCD2345",
      micros: 1048,
    },
  ]);
  db.close();
});

test("Pulse accepts only signed device requests and permitted tool calls, with the server's own key", async () => {
  const f = await fixture();
  const c = await f.signedIn();
  const token = await c.device();
  expect((await c.request(path, prompt)).status).toBe(401);
  expect((await c.request(path, { ...prompt, model: "other" }, token)).status).toBe(400);
  expect((await c.request(path, { ...prompt, tools: [{ type: "web_search" }] }, token)).status).toBe(400);
  expect((await c.request(path, { ...prompt, previous_response_id: "old" }, token)).status).toBe(400);
  const response = await c.request(
    path,
    {
      ...prompt,
      service_tier: "priority",
      apiKey: "untrusted",
      store: true,
      tools: [{ type: "function", name: "read" }],
    },
    token,
    { "x-trapgaint-project": "ignored" },
  );
  expect(response.status).toBe(200);
  const call = f.calls.at(-1);
  expect(call.options.headers.authorization).toBe("Bearer local-gateway");
  expect(call.options.headers["x-trapgaint-project"]).toBeUndefined();
  expect(JSON.parse(call.options.body)).toEqual({
    ...prompt,
    store: false,
    tools: [{ type: "function", name: "read" }],
    max_output_tokens: 8192,
  });
  expect(await usage(c, token)).toMatchObject({
    used: 1048,
    held: 0,
    remaining: allowance - 1048,
    requests: 1,
  });
  expect(await usage(c)).toEqual(await usage(c, token));
});

test("parallel requests cannot double-spend even the final fraction of the daily grant, then reset exactly at midnight", async () => {
  const f = await fixture();
  const c = await f.signedIn();
  const token = await c.device();
  const other = await c.device();
  const id = f.sql.query("select id from accounts").get().id;
  const before = await usage(c);
  f.sql
    .query(
      "insert into requests(id,account_id,day,created_at,status,micros) values('prior',?,?,?,'completed',?)",
    )
    .run(id, before.day, f.services.now, allowance - 6400);
  const releases = [];
  f.gateway(() => new Promise((resolve) => releases.push(resolve)));
  const tasks = Array.from({ length: 8 }, (_, i) => c.request(path, prompt, i % 2 ? token : other));
  await Bun.sleep(20);
  expect(releases.length).toBe(1);
  expect((await usage(c)).remaining).toBe(0);
  releases[0](Response.json({ status: "completed", usage: { input_tokens: 100, output_tokens: 19 } }));
  const results = await Promise.all(tasks);
  expect(results.filter((r) => r.status === 402).length).toBe(7);
  expect((await usage(c)).remaining).toBe(6400 - 1560);
  f.services.now = before.resetsAt - 1;
  expect((await usage(c)).used).toBeGreaterThan(0);
  f.services.now++;
  expect(await usage(c)).toMatchObject({
    remaining: allowance,
    used: 0,
    held: 0,
    resetsAt: before.resetsAt + day,
  });
  expect((await usage(c)).history[0].used).toBe(allowance - 6400 + 1560);
});

test("rejects requests when verification or gateway config is missing, never grants credits on client claims", async () => {
  const f = await fixture();
  const c = await f.signedIn();
  const token = await c.device();
  delete f.services.env.PULSE_GATEWAY_KEY;
  expect((await c.request(path, prompt, token)).status).toBe(503);
  delete f.services.env.IDENTITY_PEPPER;
  expect((await c.request("/api/account")).status).toBe(503);
  expect((await c.request("/api/device/start", {})).status).toBe(503);
});

test("rejects release funds, unknown usage stays held, and settlements are idempotent", async () => {
  const f = await fixture();
  const c = await f.signedIn();
  const token = await c.device();
  f.gateway(() => new Response("private upstream text", { status: 400 }));
  const failure = await c.request(path, prompt, token);
  expect(await failure.text()).not.toContain("private upstream text");
  expect((await usage(c)).remaining).toBe(allowance);
  f.gateway(() => Response.json({ status: "completed" }));
  await c.request(path, prompt, token);
  const held = (await usage(c)).held;
  expect(held).toBeGreaterThan(0);
  const id = f.sql.query("select id from accounts").get().id;
  const debit = await reserve(f.services, id, 100, 20);
  await debit.settle("completed", { input_tokens: 5, output_tokens: 1 });
  await debit.settle("rejected");
  expect(await usage(c)).toMatchObject({ held, used: 80, remaining: allowance - held - 80 });
  expect(charge({ input_tokens: -1, output_tokens: 2 })).toBeUndefined();
  expect(
    charge({ input_tokens: 1, output_tokens: 1, input_tokens_details: { cached_tokens: 2 } }),
  ).toBeUndefined();
});

test("streaming bills the final upstream event even when the app cancels its stream", async () => {
  const f = await fixture();
  const c = await f.signedIn();
  const token = await c.device();
  const data =
    'event: response.output_text.delta\r\ndata: {"type":"response.output_text.delta","delta":"嘻"}\r\n\r\ndata: {"type":"response.incomplete","response":{"usage":{"input_tokens":3,"output_tokens":2}}}\n\n';
  f.gateway(
    () =>
      new Response(
        new ReadableStream({
          start(controller) {
            const encoded = new TextEncoder().encode(data);
            for (const part of [encoded.slice(0, 37), encoded.slice(37, 124), encoded.slice(124)])
              controller.enqueue(part);
            controller.close();
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      ),
  );
  const reply = await c.request(path, { ...prompt, stream: true }, token);
  await reply.body.cancel();
  await f.settle();
  expect(await usage(c)).toMatchObject({ used: 104, held: 0, input: 3, output: 2 });
});
