CREATE TABLE email_challenges (
  hash TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  proof TEXT NOT NULL,
  expires INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX email_expiry ON email_challenges(expires);
CREATE TABLE subscriptions (
  account_id TEXT PRIMARY KEY REFERENCES accounts(id),
  token TEXT NOT NULL UNIQUE,
  subscribed_at INTEGER NOT NULL,
  unsubscribed_at INTEGER
);
CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,
  headline TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE campaign_recipients (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  token TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('queued','sending','accepted','skipped','unconfirmed')),
  PRIMARY KEY(campaign_id, account_id)
);
CREATE INDEX campaign_pending ON campaign_recipients(status);
