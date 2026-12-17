import { Database } from "bun:sqlite";
import email from "../migrations/0003_email_login.sql" with { type: "text" };
import pulse from "../migrations/0001_pulse.sql" with { type: "text" };
import social from "../migrations/0002_social_login.sql" with { type: "text" };

// Adapt the website's D1 statements to one persistent Bun SQLite database.
export function database(path) {
  const sql = new Database(path, { strict: true, create: true });
  sql.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000");
  const migrations = [pulse, social, email];
  sql
    .transaction(() => {
      const version = sql.query("PRAGMA user_version").get().user_version;
      if (version > migrations.length) throw new Error("A newer Pulse server is required");
      migrations.slice(version).forEach((migration) => sql.exec(migration));
      sql.exec("PRAGMA user_version = " + migrations.length);
    })
    .immediate();
  const DB = {
    prepare(query) {
      function statement(params) {
        return {
          bind(...args) {
            return statement(args);
          },
          run() {
            const meta = sql.query(query).run(...params);
            return { meta };
          },
          first() {
            return sql.query(query).get(...params);
          },
          all() {
            return { results: sql.query(query).all(...params) };
          },
        };
      }
      return statement([]);
    },
    batch(queries) {
      return sql.transaction(() => queries.map((query) => query.run()))();
    },
  };
  return { sql, DB };
}
