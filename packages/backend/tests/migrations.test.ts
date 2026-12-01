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

/** The runs table as it looked before ownership and multi-user scoping. */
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

describe("schema migration", () => {
	it("upgrades a pre-ownership database instead of failing on the new index", async () => {
		const root = await mkdtemp(join(tmpdir(), "rendering-migrate-"));
		cleanups.push(() => rm(root, { recursive: true, force: true }));
		const path = join(root, "history.db");

		const legacy = new DatabaseSync(path);
		legacy.exec(LEGACY);
		legacy.close();

		// The old shape has no user_id, and SCHEMA's index would fail if it ran before migrate.
		const database = openDatabase(path);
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

		const row = z
			.object({ user_id: z.string(), status: z.string() })
			.parse(
				database
					.prepare("SELECT user_id, status FROM runs WHERE id = 'old-1'")
					.get(),
			);
		expect(row).toEqual({ user_id: "default", status: "done" });

		const indexes = z
			.array(z.object({ name: z.string() }))
			.parse(
				database
					.prepare(
						"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'runs'",
					)
					.all(),
			)
			.map((index) => index.name);
		expect(indexes).toEqual(
			expect.arrayContaining(["runs_user_idx", "runs_owner_idx"]),
		);
		database.close();
	});
});
