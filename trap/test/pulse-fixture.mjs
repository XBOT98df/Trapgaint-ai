import { database } from "../altare/database.mjs";
import { handle } from "../server/api";

// Only the external providers are substituted.
export async function fixture(origin = "https://trapgaint.test") {
  const { sql, DB } = database(":memory:");
  const inbox = new Map();
  const tasks = [];
  const calls = [];
  const env = {
    DB,
    SITE_ORIGIN: origin,
    IDENTITY_PEPPER: "local-test-only-".repeat(3),
    PULSE_GATEWAY_KEY: "local-gateway",
  };
  Object.assign(env, {
    BILLIONMAIL_ORIGIN: "https://mail.example.test",
    BILLIONMAIL_OTP_KEY: "otp-test",
    BILLIONMAIL_PROMO_KEY: "promo-test",
    CAMPAIGN_ADMIN_KEY: "local-only-".repeat(4),
  });
  const services = {
    env,
    origin,
    now: Date.parse("2026-12-15T11:00:00Z"),
    waitUntil: (task) => tasks.push(task),
    send: async (url, options) => {
      const u = new URL(url);
      calls.push({ url, options });
      if (url === "https://mail.example.test/api/batch_mail/api/send") {
        const mail = JSON.parse(options.body);
        if (options.headers["x-api-key"] === "otp-test") inbox.set(mail.recipient, mail.attribs.code);
        return Response.json({ success: true, code: 0 });
      }
      if (u.pathname === "/v1/responses") return gateway(options);
      throw new Error("Unexpected test service");
    },
  };
  function client() {
    const jar = new Map();
    async function request(url, value, token, headers = {}) {
      const response = await handle(
        services,
        new Request(new URL(url, origin), {
          method: value === undefined ? "GET" : "POST",
          body: JSON.stringify(value),
          headers: {
            "content-type": "application/json",
            origin,
            ...(token
              ? { authorization: "Bearer " + token }
              : { cookie: [...jar.entries()].map(([key, v]) => key + "=" + v).join("; ") }),
            ...headers,
          },
        }),
      );
      for (const cookie of response.headers.getSetCookie()) {
        const [key, v] = cookie.split(";")[0].split("=");
        if (v) jar.set(key, v);
        else jar.delete(key);
      }
      return response;
    }
    async function login(email = "tester@example.com") {
      const sent = await request("/api/email/send", { email });
      if (!sent.ok) return sent;
      const address = (await sent.json()).email;
      return request("/api/email/check", { code: inbox.get(address) });
    }
    async function device() {
      const start = await (await request("/api/device/start", {})).json();
      const approval = await request("/api/device/approve", { code: start.user_code });
      if (!approval.ok) throw new Error("Device approval failed");
      return (await (await request("/api/device/token", { device_code: start.device_code })).json())
        .access_token;
    }
    return { jar, request, login, device };
  }
  async function signedIn(email) {
    const c = client();
    const response = await c.login(email);
    if (!response.ok) throw new Error("Login failed");
    return c;
  }
  let gateway = () =>
    Response.json({
      id: "resp_a",
      model: "gpt-6.3-astra",
      status: "completed",
      usage: { input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: 20 } },
    });
  return {
    sql,
    services,
    inbox,
    calls,
    client,
    signedIn,
    settle: () => Promise.all(tasks),
    gateway(fn) {
      gateway = fn;
    },
  };
}
