import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { migrate, SCHEMA } from "./migrations.ts";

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
	migrate(db);

	return db;
}
