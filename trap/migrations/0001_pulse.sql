-- All amounts are integer millionths of a US dollar. Dates follow UTC.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  phone_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE identities (
  provider TEXT NOT NULL CHECK(provider IN ('google','github','discord')),
  subject TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  PRIMARY KEY(provider, subject),
  UNIQUE(account_id, provider)
);
CREATE TABLE oauth_states (
  hash TEXT PRIMARY KEY, provider TEXT NOT NULL, verifier TEXT NOT NULL,
  device TEXT, expires INTEGER NOT NULL
);
CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('browser','device')),
  account_id TEXT REFERENCES accounts(id),
  provider TEXT, subject TEXT, email TEXT,
  challenge TEXT, phone_hash TEXT, challenge_expires INTEGER,
  expires INTEGER NOT NULL,
  CHECK(account_id IS NOT NULL OR (kind = 'browser' AND provider IS NOT NULL AND subject IS NOT NULL AND email IS NOT NULL))
);
CREATE INDEX sessions_account ON sessions(account_id);
CREATE INDEX sessions_expiry ON sessions(expires);
CREATE TABLE device_logins (
  hash TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE,
  account_id TEXT REFERENCES accounts(id), expires INTEGER NOT NULL
);
CREATE TABLE attempts (scope TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX attempts_expiry ON attempts(expires);
CREATE TABLE requests (
  id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
  day TEXT NOT NULL, created_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','completed','incomplete','unconfirmed','rejected')),
  micros INTEGER NOT NULL CHECK(micros BETWEEN 0 AND 10000000),
  input_tokens INTEGER NOT NULL DEFAULT 0, cached_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX requests_daily ON requests(account_id, day, created_at);
CREATE TRIGGER requests_credit_limit BEFORE INSERT ON requests
WHEN NEW.micros + COALESCE((SELECT SUM(micros) FROM requests WHERE account_id=NEW.account_id AND day=NEW.day),0) > 10000000
BEGIN SELECT RAISE(ABORT, 'Daily credit exceeded'); END;
CREATE TRIGGER requests_settle_once BEFORE UPDATE ON requests
WHEN OLD.status != 'pending' OR NEW.status = 'pending' OR NEW.micros > OLD.micros
  OR NEW.account_id != OLD.account_id OR NEW.day != OLD.day OR NEW.id != OLD.id
BEGIN SELECT RAISE(ABORT, 'Invalid credit settlement'); END;
