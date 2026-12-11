import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { openDatabase } from "../src/core/run/database.ts";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** The runs table as an older build wrote it, without run ownership columns. */
const LEGACY = `
CREATE TABLE runs (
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
INSERT INTO runs (id, project, workflow, input, status, started_at)
VALUES ('old-1', 'demo', 'page', '设计页面', 'done', 1000);
`;

describe("schema", () => {
	it("refuses a database written by an older schema instead of upgrading it", async () => {
		const root = await mkdtemp(join(tmpdir(), "rendering-schema-"));
		cleanups.push(() => rm(root, { recursive: true, force: true }));
		const path = join(root, "history.db");

		const legacy = new DatabaseSync(path);
		legacy.exec(LEGACY);
		legacy.close();

		// No upgrade path: the schema's own index over `user_id` fails on the old table, so the
		// operator sees the incompatibility immediately rather than a half-migrated file.
		expect(() => openDatabase(path)).toThrowError(/no such column/i);
	});

	it("creates the current schema on a fresh file", async () => {
		const root = await mkdtemp(join(tmpdir(), "rendering-schema-"));
		cleanups.push(() => rm(root, { recursive: true, force: true }));
		const database = openDatabase(join(root, "history.db"));
		const columns = z
			.array(z.object({ name: z.string() }))
			.parse(
				database.prepare("SELECT name FROM pragma_table_info('runs')").all(),
			)
			.map((column) => column.name);
		expect(columns).toEqual(
			expect.arrayContaining([
				"user_id",
				"owner",
				"lease_until",
				"cancel_requested",
				"journal",
			]),
		);
		database.close();
	});
});
