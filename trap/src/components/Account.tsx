"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Check, Laptop, LogOut, RefreshCw } from "lucide-react";
import { TrapGaintAppIcon, TrapGaintWordmark } from "./TrapGaintIcons";
import "./account.css";

type Day = {
  day: string;
  requests: number;
  input: number;
  output: number;
  used: number;
  held: number;
  cached: number;
};
type Usage = Day & {
  verified: true;
  subscribed: boolean;
  email: string;
  remaining: number;
  allowance: number;
  resetsAt: number;
  history: Day[];
};
const errors: Record<string, string> = {
  mail_unavailable: "Email delivery is unavailable. Please try again later.",
  invalid_email: "Enter a valid email address.",
  invalid_code: "That code didn’t match. Check the six digits and try again.",
  expired_code: "That code is no longer valid. Request a new code.",
  device_expired: "This desktop request expired or was already used. Start again from TrapGaint.",
  too_many: "Too many attempts. Wait a few minutes before trying again.",
  signed_out: "Your session has ended. Please sign in again.",
  unavailable: "We couldn’t reach TrapGaint. Check your connection and try again.",
};
const fmt = new Intl.NumberFormat("en-US");
const money = (value: number) => (value > 0 && value < 10000 ? "<$0.01" : "$" + (value / 1e6).toFixed(2));

async function api<T>(path: string, value?: object): Promise<T> {
  const res = await fetch("/api/" + path, {
    method: value ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    cache: "no-store",
    body: JSON.stringify(value),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.code ?? "unavailable");
  return data;
}
function issue(error: unknown) {
  return error instanceof Error && Object.hasOwn(errors, error.message) ? error.message : "unavailable";
}

function SignIn({ device, create, available }: { device: string; create: boolean; available: boolean }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function submit(check: boolean) {
    if (busy || !available) return;
    setBusy(true);
    setError("");
    try {
      if (check) {
        await api("email/check", { code });
        location.replace("/account" + (device ? "?device=" + device : ""));
        return;
      }
      const result = await api<{ email: string; previewCode?: string }>("email/send", {
        email: email.trim(),
      });
      setEmail(result.email);
      if (location.hostname === "127.0.0.1") setPreview(result.previewCode ?? "");
      setCode("");
      setSent(true);
      setWait(60);
    } catch (error) {
      setError(issue(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className="ta-welcome">
        <Link href="/" aria-label="TrapGaint home">
          <TrapGaintAppIcon size={44} />
        </Link>
        <h1>
          {sent ? "Check your inbox" : create ? "Create your TrapGaint account" : "Log in to TrapGaint"}
        </h1>
        <p>
          {sent
            ? "Enter the six-digit code sent to " + email + ". It expires in five minutes."
            : device
              ? "Verify your email to connect TrapGaint Desktop."
              : "We’ll email you a one-time sign-in code."}
        </p>
      </header>
      <form
        className="ta-options"
        onSubmit={(event) => {
          event.preventDefault();
          void submit(sent);
        }}
      >
        <label htmlFor="login-field">{sent ? "Verification code" : "Email address"}</label>
        {sent ? (
          <input
            key="code"
            id="login-field"
            className="ta-digits"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
          />
        ) : (
          <input
            key="email"
            id="login-field"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            required
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        )}
        {sent && preview && <p role="status">Local preview code · {preview}</p>}
        {(!available || error) && (
          <div className="ta-error" role="alert">
            {available ? errors[error] : errors.mail_unavailable}
          </div>
        )}
        <button className="ta-primary" disabled={!available || busy || (sent && code.length !== 6)}>
          {busy ? "Please wait…" : sent ? "Verify and continue" : "Send code"}
        </button>
      </form>
      {sent && (
        <div className="ta-code-actions">
          <button
            disabled={busy}
            onClick={() => {
              setSent(false);
              setError("");
              setCode("");
            }}
          >
            Change email
          </button>
          <button disabled={busy || wait > 0} onClick={() => void submit(false)}>
            {wait ? "Resend in " + wait + "s" : "Resend code"}
          </button>
        </div>
      )}
    </>
  );
}

function Dashboard({
  info,
  refresh,
  subscribe,
  busy,
  logout,
}: {
  info: Usage;
  refresh: () => void;
  subscribe: (enabled: boolean) => void;
  busy: boolean;
  logout: (all?: boolean) => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const reset = new Date(info.resetsAt);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(info.resetsAt - (7 - index) * 86400000);
    const day = date.toISOString().slice(0, 10);
    const row = info.history.find((item) => item.day === day);
    return {
      day,
      used: row?.used ?? 0,
      caption: date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
    };
  });
  return (
    <div className="ta-dashboard">
      <header>
        <div>
          <h1>Account &amp; usage</h1>
          <p>{info.email}</p>
        </div>
        <button type="button" className="ta-outline" onClick={() => logout()} disabled={busy}>
          <LogOut size={15} />
          Sign out
        </button>
      </header>
      <section className="ta-balance">
        <div className="ta-row">
          <span>
            <TrapGaintAppIcon size={25} />
            TrapGaint Pulse
          </span>
          <button aria-label="Refresh usage" disabled={busy} onClick={refresh}>
            <RefreshCw size={16} />
          </button>
        </div>
        <div className="ta-figure">
          <b>{money(info.remaining)}</b>
          <span>of {money(info.allowance)} left today</span>
        </div>
        <progress aria-label="Daily credits available" max={info.allowance} value={info.remaining} />
        <div className="ta-totals">
          <span>
            {money(info.used)} used{info.held > 0 ? " · " + money(info.held) + " on hold" : ""}
          </span>
          <time dateTime={reset.toISOString()} title={reset.toLocaleString()}>
            Resets at 00:00 UTC
          </time>
        </div>
        {info.held > 0 && (
          <p className="ta-note">
            Funds are reserved while a response is in progress. If usage can’t be confirmed, the hold lasts
            until the daily reset.
          </p>
        )}
        {info.remaining === 0 && (
          <p className="ta-note" role="status">
            No credits available right now. Check for active requests or switch to another provider.
          </p>
        )}
      </section>
      <div className="ta-grid">
        <section>
          <h2>Today</h2>
          <dl>
            {[
              ["Requests", info.requests],
              ["Input tokens", info.input],
              ["Cached input", info.cached],
              ["Output tokens", info.output],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{fmt.format(Number(value))}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section>
          <div className="ta-row">
            <h2>Last 7 days</h2>
            <span>{money(days.reduce((sum, row) => sum + row.used, 0))}</span>
          </div>
          <ol className="ta-chart">
            {days.map((row) => (
              <li
                key={row.day}
                title={row.day + " · " + money(row.used)}
                aria-label={row.day + ", " + money(row.used)}
              >
                <div>
                  <i style={{ height: (row.used / info.allowance) * 100 + "%" }} />
                </div>
                <span>{row.caption}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
      <label className="ta-subscribe">
        <input
          type="checkbox"
          checked={info.subscribed}
          disabled={busy}
          onChange={(e) => subscribe(e.target.checked)}
        />
        Email me TrapGaint product updates and offers. I can unsubscribe anytime.
      </label>
      <footer>
        <Link href="/pricing">
          How credits work <ArrowUpRight size={14} />
        </Link>
        {confirm ? (
          <span>
            Sign out everywhere?{" "}
            <button disabled={busy} onClick={() => logout(true)}>
              Confirm
            </button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
          </span>
        ) : (
          <button onClick={() => setConfirm(true)}>Sign out of all devices</button>
        )}
      </footer>
    </div>
  );
}

export function Account({ login = false, available = true }: { login?: boolean; available?: boolean }) {
  const [user, setUser] = useState<Usage | null>();
  const [params, setParams] = useState({ device: "", create: false });
  const [decision, setDecision] = useState<"approved" | "denied">();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (initial = false) => {
      const query = new URLSearchParams(location.search);
      const device = query.get("device") ?? "";
      const validDevice = /^[A-HJ-NP-Z2-9]{8}$/.test(device) ? device : "";
      if (initial) {
        setParams({ device: validDevice, create: query.get("flow") === "signup" });
        const reason = query.get("error");
        if (reason && Object.hasOwn(errors, reason)) {
          query.delete("error");
          window.history.replaceState(null, "", location.pathname + (query.size ? "?" + query : ""));
          setError(reason);
          setUser(null);
          return;
        }
      }
      try {
        const data = await api<Usage>("account");
        if (login) return location.replace("/account" + (validDevice ? "?device=" + validDevice : ""));
        setUser(data);
        setError("");
      } catch (err) {
        const reason = issue(err);
        if (!initial || reason !== "signed_out") setError(reason);
        if (initial || reason === "signed_out") setUser(null);
      }
    },
    [login],
  );
  const resetsAt = user?.resetsAt;
  useEffect(() => {
    const initial = setTimeout(() => void load(true), 0);
    return () => clearTimeout(initial);
  }, [load]);
  useEffect(() => {
    if (!resetsAt || params.device) return;
    const refresh = () => {
      if (!document.hidden) void load();
    };
    const timer = setInterval(refresh, 30000);
    const rollover = setTimeout(refresh, Math.max(1000, Math.min(86401000, resetsAt - Date.now() + 500)));
    window.addEventListener("focus", refresh);
    return () => {
      clearInterval(timer);
      clearTimeout(rollover);
      window.removeEventListener("focus", refresh);
    };
  }, [resetsAt, params.device, load]);

  async function perform(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      const reason = issue(err);
      if (reason === "signed_out") setUser(null);
      setError(reason);
    } finally {
      setBusy(false);
    }
  }
  function logout(all = false) {
    void perform(async () => {
      await api(all ? "logout/all" : "logout", {});
      location.replace("/login" + (params.device ? "?device=" + params.device : ""));
    });
  }
  function decide(approve: boolean) {
    void perform(async () => {
      await api(approve ? "device/approve" : "device/deny", { code: params.device });
      setDecision(approve ? "approved" : "denied");
      window.history.replaceState(null, "", "/account");
    });
  }
  const dashboard = user?.verified && !params.device;
  return (
    <div className={dashboard ? "ta-shell" : "ta-shell ta-auth"}>
      <div className="ta-brand">
        {dashboard && (
          <Link href="/" aria-label="TrapGaint home">
            <TrapGaintWordmark size={22} />
          </Link>
        )}
        {dashboard ? (
          <Link href="/download">
            Download <ArrowUpRight size={14} />
          </Link>
        ) : (
          <Link href="/">
            <ArrowLeft size={15} /> Back to TrapGaint
          </Link>
        )}
      </div>
      <section className={dashboard ? "ta-content" : "ta-content ta-center"}>
        {error && (
          <div role="alert" className="ta-error">
            {errors[error]}
          </div>
        )}
        {user === undefined ? (
          <p role="status">Checking your account…</p>
        ) : !user ? (
          <SignIn {...params} available={available} />
        ) : dashboard ? (
          <Dashboard
            subscribe={(subscribed) =>
              void perform(async () => {
                await api("mail/subscription", { subscribed });
                await load();
              })
            }
            info={user}
            refresh={() => void perform(() => load())}
            busy={busy}
            logout={logout}
          />
        ) : decision ? (
          <>
            <Check size={34} />
            <h1>{decision === "approved" ? "Desktop connected" : "Request declined"}</h1>
            <p>
              {decision === "approved"
                ? "Return to TrapGaint to start coding. You can close this tab."
                : "You can close this tab."}
            </p>
            <a href="/account" className="ta-primary">
              View usage
            </a>
          </>
        ) : (
          <>
            <Laptop size={40} strokeWidth={1.4} />
            <h1>Connect TrapGaint Desktop?</h1>
            <p>Only approve if this code matches the one in your app.</p>
            <strong className="ta-code">
              {params.device.slice(0, 4)}–{params.device.slice(4)}
            </strong>
            <div className="ta-options">
              <button className="ta-primary" onClick={() => decide(true)} disabled={busy}>
                Connect desktop
              </button>
              <button className="ta-outline" onClick={() => decide(false)} disabled={busy}>
                Decline
              </button>
            </div>
            <small>
              {user.email} · <button onClick={() => logout()}>Sign out</button>
            </small>
          </>
        )}
      </section>
      {!dashboard && (
        <footer className="ta-caption">
          <Link href="/terms">Terms of Service</Link>
          <span aria-hidden="true">·</span>
          <Link href="/privacy">Privacy Policy</Link>
        </footer>
      )}
    </div>
  );
}
