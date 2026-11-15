import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA } from "./migrations.ts";

/** Open a SQLite database (creating the schema when needed). WAL + NORMAL is fast and safe enough locally. */
export function openDatabase(path: string): DatabaseSync {
	if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });

	const db = new DatabaseSync(path);
	db.exec("PRAGMA journal_mode = WAL");
	db.exec("PRAGMA synchronous = NORMAL");
	db.exec("PRAGMA foreign_keys = ON");
	db.exec("PRAGMA busy_timeout = 5000");
	db.exec(SCHEMA);

	return db;
}

/** Shrink the file: checkpoint then VACUUM, since pages left in the WAL never shrink the database. */
export function compactDatabase(db: DatabaseSync): void {
	db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
	db.exec("VACUUM");
	db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
}
