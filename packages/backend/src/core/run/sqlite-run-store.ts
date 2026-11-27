import type { DatabaseSync } from "node:sqlite";
import { compactDatabase } from "./database";
import type { RenderingEvent } from "./event-bus";
import type {
	ArtifactRecord,
	RunRecord,
	RunStatus,
	RunStore,
	RunSummary,
} from "./run-store";

interface RunRow {
	id: string;
	project: string;
	workflow: string;
	input: string;
	status: string;
	started_at: number;
	ended_at: number | null;
	duration_ms: number | null;
	error: string | null;
	pass_count: number | null;
	warn_count: number | null;
	fail_count: number | null;
}

export class SqliteRunStore implements RunStore {
	readonly #db: DatabaseSync;
	readonly #seq = new Map<string, number>();

	constructor(db: DatabaseSync) {
		this.#db = db;
	}

	create(input: {
		id: string;
		project: string;
		workflow: string;
		input: string;
		startedAt: number;
		status?: RunStatus;
	}): void {
		this.#db
			.prepare(
				"INSERT INTO runs (id, project, workflow, input, status, started_at) VALUES (?, ?, ?, ?, ?, ?)",
			)
			.run(
				input.id,
				input.project,
				input.workflow,
				input.input,
				input.status ?? "running",
				input.startedAt,
			);
		this.#seq.set(input.id, 0);
	}

	appendEvent(runId: string, event: RenderingEvent): void {
		const row = this.#seq.has(runId)
			? undefined
			: this.#db
					.prepare(
						"SELECT COALESCE(MAX(seq), -1) + 1 AS seq FROM events WHERE run_id = ?",
					)
					.get(runId);
		const seq = this.#seq.get(runId) ?? Number(row?.seq ?? 0);
		this.#seq.set(runId, seq + 1);

		this.#db
			.prepare(
				"INSERT INTO events (run_id, seq, at, type, payload) VALUES (?, ?, ?, ?, ?)",
			)
			.run(runId, seq, Date.now(), event.type, JSON.stringify(event));
	}

	addArtifacts(runId: string, artifacts: readonly ArtifactRecord[]): void {
		const insert = this.#db.prepare(
			"INSERT OR REPLACE INTO artifacts (run_id, name, kind, bytes, path) VALUES (?, ?, ?, ?, ?)",
		);
		for (const artifact of artifacts) {
			insert.run(
				runId,
				artifact.name,
				artifact.kind,
				artifact.bytes,
				artifact.path,
			);
		}
	}

	markRunning(runId: string): void {
		this.#db
			.prepare(
				"UPDATE runs SET status = 'running', error = NULL, ended_at = NULL WHERE id = ?",
			)
			.run(runId);
	}

	pause(runId: string): void {
		this.#db
			.prepare("UPDATE runs SET status = 'paused' WHERE id = ?")
			.run(runId);
	}

	finish(
		runId: string,
		input: { endedAt: number; durationMs: number; summary: RunSummary },
	): void {
		this.#db
			.prepare(
				`UPDATE runs SET status = 'done', ended_at = ?, duration_ms = ?, ok = ?,
         pass_count = ?, warn_count = ?, fail_count = ? WHERE id = ?`,
			)
			.run(
				input.endedAt,
				input.durationMs,
				input.summary.fail === 0 ? 1 : 0,
				input.summary.pass,
				input.summary.warn,
				input.summary.fail,
				runId,
			);
	}

	fail(runId: string, input: { endedAt: number; error: string }): void {
		this.#db
			.prepare(
				"UPDATE runs SET status = 'failed', ended_at = ?, error = ? WHERE id = ?",
			)
			.run(input.endedAt, input.error, runId);
	}

	cancel(runId: string, input: { endedAt: number; error: string }): void {
		this.#db
			.prepare(
				"UPDATE runs SET status = 'cancelled', ended_at = ?, error = ? WHERE id = ?",
			)
			.run(input.endedAt, input.error, runId);
	}

	list(limit: number, project?: string): readonly RunRecord[] {
		const rows = (project === undefined
			? this.#db
					.prepare("SELECT * FROM runs ORDER BY started_at DESC LIMIT ?")
					.all(limit)
			: this.#db
					.prepare(
						"SELECT * FROM runs WHERE project = ? ORDER BY started_at DESC LIMIT ?",
					)
					.all(project, limit)) as unknown as RunRow[];
		return rows.map(toRecord);
	}

	countByProject(project: string): number {
		const row = this.#db
			.prepare("SELECT count(*) AS n FROM runs WHERE project = ?")
			.get(project) as unknown as { n: number };
		return row.n;
	}

	deleteByProject(project: string): number {
		const before = this.countByProject(project);
		this.#db.prepare("DELETE FROM runs WHERE project = ?").run(project);
		return before;
	}

	get(id: string): RunRecord | undefined {
		const row = this.#db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as
			| RunRow
			| undefined;
		return row ? toRecord(row) : undefined;
	}

	events(id: string, limit = 500): readonly RenderingEvent[] {
		const rows = this.#db
			.prepare(
				"SELECT payload FROM events WHERE run_id = ? ORDER BY seq ASC LIMIT ?",
			)
			.all(id, limit) as unknown as { payload: string }[];
		return rows.map((row) => JSON.parse(row.payload) as RenderingEvent);
	}

	artifacts(id: string): readonly ArtifactRecord[] {
		return this.#db
			.prepare(
				"SELECT name, kind, bytes, path FROM artifacts WHERE run_id = ? ORDER BY name",
			)
			.all(id) as unknown as ArtifactRecord[];
	}

	prune(keep: number): number {
		const stale = this.#db
			.prepare("SELECT id FROM runs ORDER BY started_at DESC LIMIT -1 OFFSET ?")
			.all(keep) as unknown as { id: string }[];

		const remove = this.#db.prepare("DELETE FROM runs WHERE id = ?");
		for (const row of stale) remove.run(row.id);
		if (stale.length > 0) compactDatabase(this.#db);
		return stale.length;
	}

	close(): void {
		this.#db.close();
	}
}

function toRecord(row: RunRow): RunRecord {
	const summary: RunSummary | null =
		row.pass_count === null
			? null
			: {
					pass: row.pass_count,
					warn: row.warn_count ?? 0,
					fail: row.fail_count ?? 0,
				};

	return {
		id: row.id,
		project: row.project,
		workflow: row.workflow,
		input: row.input,
		status: row.status as RunStatus,
		startedAt: row.started_at,
		endedAt: row.ended_at,
		durationMs: row.duration_ms,
		error: row.error,
		summary,
	};
}
