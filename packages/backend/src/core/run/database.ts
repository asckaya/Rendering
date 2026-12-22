import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * The one schema.
 *
 * Fresh databases create it here. An existing file with an older schema fails on the first query
 * that expects a newer column; there is no upgrade path.
 */
const SCHEMA = `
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

-- Every model call's token counters, keyed by the seq of its agent:turn event.
CREATE TABLE IF NOT EXISTS model_calls (
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL,
  step TEXT NOT NULL DEFAULT '',
  provider TEXT,
  model TEXT,
  stop_reason TEXT NOT NULL DEFAULT '',
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_1h_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  image_output_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cost_input REAL,
  cost_output REAL,
  cost_cache_read REAL,
  cost_cache_write REAL,
  cost_total REAL,
  cost_provider_reported INTEGER,
  PRIMARY KEY (run_id, seq)
);

-- Run-level roll-up maintained with each model call, so run lists stay one query.
CREATE TABLE IF NOT EXISTS run_usage (
  run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  calls INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_1h_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens INTEGER NOT NULL DEFAULT 0,
  image_output_tokens INTEGER NOT NULL DEFAULT 0,
  total_tokens INTEGER NOT NULL DEFAULT 0,
  cost_input REAL,
  cost_output REAL,
  cost_cache_read REAL,
  cost_cache_write REAL,
  cost_total REAL,
  cost_provider_reported INTEGER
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

CREATE INDEX IF NOT EXISTS runs_started_idx ON runs(started_at DESC);
CREATE INDEX IF NOT EXISTS runs_project_idx ON runs(project, started_at DESC);
CREATE INDEX IF NOT EXISTS runs_user_idx ON runs(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS runs_owner_idx ON runs(owner, status, lease_until);
CREATE INDEX IF NOT EXISTS events_run_idx ON events(run_id, seq);
CREATE INDEX IF NOT EXISTS model_calls_run_idx ON model_calls(run_id);
CREATE INDEX IF NOT EXISTS threads_user_idx ON threads(user_id);
`;

/** Open a SQLite database (creating the schema when needed). WAL + NORMAL is fast and safe enough locally. */
export function openDatabase(path: string): DatabaseSync {
	if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });

	const db = new DatabaseSync(path);
	// Workers open the same file at once: the timeout must be in place before the WAL switch,
	// which needs a brief exclusive lock and otherwise fails immediately with SQLITE_BUSY.
	db.exec("PRAGMA busy_timeout = 5000");
	db.exec("PRAGMA journal_mode = WAL");
	db.exec("PRAGMA synchronous = NORMAL");
	db.exec("PRAGMA foreign_keys = ON");
	db.exec(SCHEMA);

	return db;
}
