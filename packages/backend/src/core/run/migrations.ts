/**
 * Database schema.
 *
 * Development rule: change the schema in place with no forward compatibility; `pnpm db:reset` rebuilds.
 * Versioned migrations (`PRAGMA user_version` plus incremental SQL) arrive when real user data exists.
 */
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id          TEXT PRIMARY KEY,
  project     TEXT NOT NULL DEFAULT 'default',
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
  fail_count  INTEGER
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

CREATE INDEX IF NOT EXISTS runs_started_idx ON runs(started_at DESC);
CREATE INDEX IF NOT EXISTS runs_project_idx ON runs(project, started_at DESC);
CREATE INDEX IF NOT EXISTS events_run_idx ON events(run_id, seq);
`;
