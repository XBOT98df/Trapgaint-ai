-- D1 applies each migration as one transaction. Restore the same parent IDs
-- before commit so existing sessions, identities and usage keep their accounts.
PRAGMA defer_foreign_keys = ON;
CREATE TABLE account_backup AS SELECT id,email,phone_hash,created_at FROM accounts;
DROP TABLE accounts;
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  phone_hash TEXT UNIQUE,
  created_at INTEGER NOT NULL
);
INSERT INTO accounts(id,email,phone_hash,created_at)
SELECT id,email,phone_hash,created_at FROM account_backup;
DROP TABLE account_backup;
