import { expect, test } from "bun:test";
import { fixture } from "./pulse-fixture.mjs";
import { dispatch } from "../server/mail";
import { allowance, minute } from "../server/shared";

const send = "/api/email/send";
const check = "/api/email/check";
const email = "first@example.com";
const promo = "/api/mail/campaign";
const subscribe = "/api/mail/subscription";
const campaign = { action: "send", id: "launch", headline: "News", message: "New features" };

test("BillionMail sign-in is single-use, bound to the requesting browser and grants one daily balance", async () => {
  const f = await fixture();
  const c = f.client();
  const sent = await c.request(send, { email: "Te.st+one@googlemail.com" });
  expect(await sent.json()).toEqual({ email: "test@gmail.com", sent: true, retryAfter: 60 });
  expect(sent.headers.get("set-cookie")).toContain("HttpOnly; SameSite=Lax; Secure");
  expect((await c.request("/api/account")).status).toBe(401);
  const code = f.inbox.get("test@gmail.com");
  expect(code).toMatch(/^\d{6}$/);
  const mail = JSON.parse(f.calls[0].options.body);
  expect(mail).toEqual({ recipient: "test@gmail.com", addresser: "pulse@trapgaint.bond", attribs: { code } });
  expect((await f.client().request(check, { code })).status).toBe(401);
  expect((await c.request(check, { code }, undefined, { origin: "https://example.org" })).status).toBe(403);
  const attempts = await Promise.all([c.request(check, { code }), c.request(check, { code })]);
  expect(attempts.filter((r) => r.ok)).toHaveLength(1);
  expect((await c.request(check, { code })).status).toBe(401);
  expect(await (await c.request("/api/account")).json()).toMatchObject({
    verified: true,
    remaining: allowance,
    subscribed: false,
  });
  f.services.now += minute;
  await f.signedIn("test@gmail.com");
  expect(f.sql.query("SELECT count(*) AS n FROM accounts").get().n).toBe(1);
});

test("invalid addresses, cross-site sends and missing or failed delivery cannot provision accounts", async () => {
  const f = await fixture();
  const c = f.client();
  for (const bad of ["bad..name@example.com", "a,b@example.com", "x@y.net\n", [email]])
    expect((await c.request(send, { email: bad })).status).toBe(400);
  expect((await c.request(send, { email }, undefined, { origin: "https://other.test" })).status).toBe(403);
  f.services.env.BILLIONMAIL_ORIGIN = "http://insecure.example";
  expect((await c.request(send, { email })).status).toBe(503);
  expect(f.calls).toHaveLength(0);
  f.services.env.BILLIONMAIL_ORIGIN = "https://mail.example.test";
  f.services.send = async () =>
    Response.json({ success: false, code: 1001, msg: "private upstream failure" });
  const failure = await c.request(send, { email });
  expect(failure.status).toBe(503);
  expect(await failure.text()).not.toContain("private upstream failure");
  expect(f.sql.query("SELECT count(*) AS n FROM email_challenges").get().n).toBe(0);
  expect(f.sql.query("SELECT count(*) AS n FROM accounts").get().n).toBe(0);
});

test("cooldown, replacement, expiry and attempt limits protect OTPs", async () => {
  const f = await fixture();
  const c = f.client();
  await c.request(send, { email });
  const code = f.inbox.get(email);
  expect((await c.request(send, { email })).status).toBe(429);
  const wrong = code === "000000" ? "123456" : "000000";
  for (let i = 0; i < 5; i++) expect((await c.request(check, { code: wrong })).status).toBe(400);
  expect((await c.request(check, { code })).status).toBe(401);
  f.services.now += minute;
  await c.request(send, { email });
  const previous = f.inbox.get(email);
  f.services.now += minute;
  const other = f.client();
  await other.request(send, { email });
  expect((await c.request(check, { code: previous })).status).toBe(401);
  f.services.now += 5 * minute;
  expect((await other.request(check, { code: f.inbox.get(email) })).status).toBe(401);
});

test("only opted-in users receive a campaign, once, and unsubscribe is honored before dispatch", async () => {
  const f = await fixture();
  const first = await f.signedIn(email);
  const second = await f.signedIn("second@example.com");
  const third = await f.signedIn("third@example.com");
  const key = f.services.env.CAMPAIGN_ADMIN_KEY;
  expect((await first.request(promo, campaign)).status).toBe(403);
  expect((await f.client().request(subscribe, { subscribed: true })).status).toBe(401);
  expect(await (await first.request(promo, { ...campaign, action: "preview" }, key)).json()).toEqual({
    total: 0,
  });
  await first.request(subscribe, { subscribed: true });
  await second.request(subscribe, { subscribed: true });
  expect(await (await first.request(promo, campaign, key)).json()).toEqual({ queued: 2 });
  await third.request(subscribe, { subscribed: true });
  expect((await first.request(promo, campaign, key)).status).toBe(409);
  await second.request(subscribe, { subscribed: false });
  await Promise.all([dispatch(f.services), dispatch(f.services), dispatch(f.services)]);
  const promos = f.calls.filter((call) => call.options.headers["x-api-key"] === "promo-test");
  expect(promos).toHaveLength(1);
  const data = JSON.parse(promos[0].options.body);
  expect(data.recipient).toBe(email);
  expect(data.attribs).toMatchObject({ headline: "News", message: "New features" });
  expect(data.attribs.code).toBeUndefined();
  const link = data.attribs.unsubscribe;
  const guest = f.client();
  expect((await guest.request(link)).status).toBe(200);
  expect((await (await first.request("/api/account")).json()).subscribed).toBe(true);
  expect((await guest.request(link, {})).status).toBe(200);
  expect((await (await first.request("/api/account")).json()).subscribed).toBe(false);
  expect(await (await first.request(promo, { ...campaign, action: "preview" }, key)).json()).toEqual({
    total: 1,
  });
});
