import { z } from "zod";

/**
 * Database schema.
 *
 * Fresh databases get the current shape from `SCHEMA`; existing ones are upgraded by `migrate`.
 * The product now keeps real history, so a schema change must never require `pnpm db:reset`.
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id          TEXT PRIMARY KEY,
  project     TEXT NOT NULL DEFAULT 'default',
  user_id     TEXT NOT NULL DEFAULT 'default',
  workflow    TEXT NOT NULL,
  input       TEXT NOT NULL,
  status      TEXT NOT NULL,
  started_at  INTEGER NOT NULL,
  ended_at    INTEGER,
  duration_ms INTEGER,
  error       TEXT,
  ok          INTEGER,
  pass_count  INTEGER,
  warn_count  INTEGER,
  fail_count  INTEGER,
  owner       TEXT,
  lease_until INTEGER,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  journal     TEXT
);

CREATE TABLE IF NOT EXISTS events (
  run_id  TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq     INTEGER NOT NULL,
  at      INTEGER NOT NULL,
  type    TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (run_id, seq)
);

CREATE TABLE IF NOT EXISTS artifacts (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  name   TEXT NOT NULL,
  kind   TEXT NOT NULL,
  bytes  INTEGER NOT NULL,
  path   TEXT NOT NULL,
  PRIMARY KEY (run_id, name)
);

CREATE TABLE IF NOT EXISTS threads (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  title      TEXT,
  pinned     INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS preview_keys (
  key        TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  project    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  disabled   INTEGER NOT NULL DEFAULT 0
);
`;

const columnRow = z.object({ name: z.string() });

/** Add a column only when an older database lacks it; fresh databases already have it from `SCHEMA`. */
function ensureColumn(
	db: { exec(sql: string): void; prepare(sql: string): { all(): unknown } },
	table: string,
	column: string,
	definition: string,
): void {
	const columns = z
		.array(columnRow)
		.parse(db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all());
	if (columns.some((item) => item.name === column)) return;
	try {
		db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
	} catch (error) {
		// Every worker opens the database at boot; the loser of the check-then-ALTER race
		// sees the column already there. Only that outcome is benign.
		if (!/duplicate column name/i.test(String(error))) throw error;
	}
}

/**
 * In-place upgrade for databases created before run ownership and multi-user scoping.
 * Idempotent: every step checks the current shape before changing it.
 */
export function migrate(db: {
	exec(sql: string): void;
	prepare(sql: string): { all(): unknown };
}): void {
	ensureColumn(db, "runs", "user_id", "TEXT NOT NULL DEFAULT 'default'");
	ensureColumn(db, "runs", "owner", "TEXT");
	ensureColumn(db, "runs", "lease_until", "INTEGER");
	ensureColumn(db, "runs", "cancel_requested", "INTEGER NOT NULL DEFAULT 0");
	ensureColumn(db, "runs", "journal", "TEXT");
	// Indexes come after the columns they reference: a fresh database gets both from SCHEMA,
	// an old one would fail on `user_id` if the index ran first.
	for (const statement of [
		"CREATE INDEX IF NOT EXISTS runs_started_idx ON runs(started_at DESC)",
		"CREATE INDEX IF NOT EXISTS runs_project_idx ON runs(project, started_at DESC)",
		"CREATE INDEX IF NOT EXISTS runs_user_idx ON runs(user_id, started_at DESC)",
		"CREATE INDEX IF NOT EXISTS runs_owner_idx ON runs(owner, status, lease_until)",
		"CREATE INDEX IF NOT EXISTS events_run_idx ON events(run_id, seq)",
		"CREATE INDEX IF NOT EXISTS threads_user_idx ON threads(user_id)",
	])
		db.exec(statement);
}
