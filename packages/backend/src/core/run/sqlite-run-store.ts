import type { DatabaseSync, StatementSync } from "node:sqlite";
import { z } from "zod";
import type { RenderingEvent } from "./event-bus.ts";
import type { Answers, QuestionForm } from "./questions.ts";
import type {
	ArtifactRecord,
	RunRecord,
	RunStatus,
	RunStore,
	RunSummary,
	StoredEvent,
} from "./run-store.ts";

/**
 * Rows are validated rather than asserted: `node:sqlite` hands back plain records, and a schema
 * change that outlived its code should surface as a clear error instead of `undefined` fields.
 */
const RUN_STATUSES = [
	"queued",
	"running",
	"paused",
	"done",
	"failed",
	"cancelled",
] as const satisfies readonly RunStatus[];

const runRow = z.object({
	id: z.string(),
	project: z.string(),
	user_id: z.string(),
	workflow: z.string(),
	input: z.string(),
	status: z.enum(RUN_STATUSES),
	started_at: z.number(),
	ended_at: z.number().nullable(),
	duration_ms: z.number().nullable(),
	error: z.string().nullable(),
	pass_count: z.number().nullable(),
	warn_count: z.number().nullable(),
	fail_count: z.number().nullable(),
	owner: z.string().nullable(),
	lease_until: z.number().nullable(),
	cancel_requested: z.number(),
});
type RunRow = z.infer<typeof runRow>;

const artifactRow = z.object({
	name: z.string(),
	kind: z.string(),
	bytes: z.number(),
	path: z.string(),
});
const idRow = z.object({ id: z.string() });
const countRow = z.object({ n: z.number() });
const projectCountRow = z.object({ project: z.string(), n: z.number() });
const threadRow = z.object({
	id: z.string(),
	title: z.string().nullable(),
	pinned: z.number(),
});
const payloadRow = z.object({ payload: z.string() });
const seqRow = z.object({ seq: z.number(), payload: z.string() });
const cancelRow = z.object({ cancel_requested: z.number() });

interface QuestionEvent {
	readonly type: "question:asked";
	readonly formId: string;
	readonly form?: string;
	readonly title: string;
	readonly questions: QuestionForm["questions"];
}

interface AnswerEvent {
	readonly type: "question:answered";
	readonly formId: string;
	readonly answers: Answers;
}

export class SqliteRunStore implements RunStore {
	readonly #db: DatabaseSync;
	readonly #statements = new Map<string, StatementSync>();

	constructor(db: DatabaseSync) {
		this.#db = db;
	}

	/** Compiling SQL is a parse; the statements are immutable and safe to reuse. */
	#sql(text: string): StatementSync {
		const cached = this.#statements.get(text);
		if (cached !== undefined) return cached;
		const statement = this.#db.prepare(text);
		this.#statements.set(text, statement);
		return statement;
	}

	create(input: {
		id: string;
		project: string;
		userId?: string;
		workflow: string;
		input: string;
		startedAt: number;
		status?: RunStatus;
	}): void {
		this.#sql(
			"INSERT INTO runs (id, project, user_id, workflow, input, status, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
		).run(
			input.id,
			input.project,
			input.userId ?? "default",
			input.workflow,
			input.input,
			input.status ?? "running",
			input.startedAt,
		);
	}

	appendEvent(runId: string, event: RenderingEvent): number {
		// Sequence is allocated by the database, never by a process cache: two workers can append
		// to one run (recovery, cross-worker answers) and must not mint the same position.
		const row = z.object({ seq: z.number() }).parse(
			this.#sql(
				`INSERT INTO events (run_id, seq, at, type, payload)
						 VALUES (?, (SELECT COALESCE(MAX(seq), -1) + 1 FROM events WHERE run_id = ?), ?, ?, ?)
						 RETURNING seq`,
			).get(runId, runId, Date.now(), event.type, JSON.stringify(event)),
		);
		return row.seq;
	}

	addArtifacts(runId: string, artifacts: readonly ArtifactRecord[]): void {
		const insert = this.#sql(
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
		this.#sql(
			"UPDATE runs SET status = 'running', error = NULL, ended_at = NULL WHERE id = ?",
		).run(runId);
	}

	/** A run waiting for a process-wide slot: accepted, addressable, not executing yet. */
	markQueued(runId: string): void {
		this.#sql("UPDATE runs SET status = 'queued' WHERE id = ?").run(runId);
	}

	pause(runId: string): void {
		this.#sql("UPDATE runs SET status = 'paused' WHERE id = ?").run(runId);
	}

	finish(
		runId: string,
		input: { endedAt: number; durationMs: number; summary: RunSummary },
	): void {
		this.#sql(
			`UPDATE runs SET status = 'done', ended_at = ?, duration_ms = ?, ok = ?,
         pass_count = ?, warn_count = ?, fail_count = ?
         WHERE id = ? AND status NOT IN ('done', 'failed', 'cancelled')`,
		).run(
			input.endedAt,
			input.durationMs,
			input.summary.fail === 0 ? 1 : 0,
			input.summary.pass,
			input.summary.warn,
			input.summary.fail,
			runId,
		);
	}

	fail(runId: string, input: { endedAt: number; error: string }): boolean {
		// A finished run has a duration whatever the outcome; the transcript prints it instead of
		// guessing from the status.
		const result = this.#sql(
			"UPDATE runs SET status = 'failed', ended_at = ?, duration_ms = ? - started_at, error = ? WHERE id = ? AND status NOT IN ('done', 'failed', 'cancelled')",
		).run(input.endedAt, input.endedAt, input.error, runId);
		return Number(result.changes) > 0;
	}

	cancel(runId: string, input: { endedAt: number; error: string }): boolean {
		// A finished run has a duration whatever the outcome; the transcript prints it instead of
		// guessing from the status.
		const result = this.#sql(
			"UPDATE runs SET status = 'cancelled', ended_at = ?, duration_ms = ? - started_at, error = ? WHERE id = ? AND status NOT IN ('done', 'failed', 'cancelled')",
		).run(input.endedAt, input.endedAt, input.error, runId);
		return Number(result.changes) > 0;
	}

	list(
		limit: number,
		filter: { readonly project?: string; readonly userId?: string } = {},
	): readonly RunRecord[] {
		const clauses: string[] = [];
		const values: (string | number)[] = [];
		if (filter.project !== undefined) {
			clauses.push("project = ?");
			values.push(filter.project);
		}
		if (filter.userId !== undefined) {
			clauses.push("user_id = ?");
			values.push(filter.userId);
		}
		const where = clauses.length === 0 ? "" : `WHERE ${clauses.join(" AND ")}`;
		const rows = this.#sql(
			`SELECT * FROM runs ${where} ORDER BY started_at DESC LIMIT ?`,
		).all(...values, limit);
		return runRow.array().parse(rows).map(toRecord);
	}

	recoverable(owner: string, limit: number): readonly RunRecord[] {
		const rows = this.#sql(
			`SELECT * FROM runs
         WHERE status IN ('queued', 'running', 'paused')
           AND (owner = ? OR (owner IS NULL AND status = 'paused'))
         ORDER BY started_at DESC LIMIT ?`,
		).all(owner, limit);
		return runRow.array().parse(rows).map(toRecord);
	}

	countByProject(project: string, userId?: string): number {
		const row =
			userId === undefined
				? this.#sql("SELECT count(*) AS n FROM runs WHERE project = ?").get(
						project,
					)
				: this.#sql(
						"SELECT count(*) AS n FROM runs WHERE project = ? AND user_id = ?",
					).get(project, userId);
		return countRow.parse(row).n;
	}

	countsByProject(userId: string): ReadonlyMap<string, number> {
		const rows = projectCountRow
			.array()
			.parse(
				this.#sql(
					"SELECT project, count(*) AS n FROM runs WHERE user_id = ? GROUP BY project",
				).all(userId),
			);
		return new Map(rows.map((row) => [row.project, row.n]));
	}

	deleteByProject(project: string, userId?: string): number {
		const before = this.countByProject(project, userId);
		if (userId === undefined)
			this.#sql("DELETE FROM runs WHERE project = ?").run(project);
		else
			this.#sql("DELETE FROM runs WHERE project = ? AND user_id = ?").run(
				project,
				userId,
			);
		return before;
	}

	deleteRuns(ids: readonly string[]): number {
		let deleted = 0;
		for (let offset = 0; offset < ids.length; offset += 500) {
			const batch = ids.slice(offset, offset + 500);
			if (batch.length === 0) continue;
			const placeholders = batch.map(() => "?").join(", ");
			const result = this.#sql(
				`DELETE FROM runs WHERE id IN (${placeholders})`,
			).run(...batch);
			deleted += Number(result.changes);
		}
		return deleted;
	}

	threads(
		ids: readonly string[],
		userId: string,
	): ReadonlyMap<string, { title: string | null; pinned: boolean }> {
		const result = new Map<string, { title: string | null; pinned: boolean }>();
		for (let offset = 0; offset < ids.length; offset += 500) {
			const batch = ids.slice(offset, offset + 500);
			if (batch.length === 0) continue;
			const placeholders = batch.map(() => "?").join(", ");
			const rows = threadRow
				.array()
				.parse(
					this.#sql(
						`SELECT id, title, pinned FROM threads WHERE user_id = ? AND id IN (${placeholders})`,
					).all(userId, ...batch),
				);
			for (const row of rows)
				result.set(row.id, {
					title: row.title,
					pinned: row.pinned === 1,
				});
		}
		return result;
	}

	setThread(
		id: string,
		userId: string,
		patch: { title?: string | null; pinned?: boolean },
	): void {
		const current = this.threads([id], userId).get(id);
		const title =
			patch.title === undefined ? (current?.title ?? null) : patch.title;
		const pinned = patch.pinned ?? current?.pinned ?? false;
		this.#sql(
			`INSERT INTO threads (id, user_id, title, pinned, updated_at)
				 VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(id) DO UPDATE SET
				   user_id = excluded.user_id,
				   title = excluded.title,
				   pinned = excluded.pinned,
				   updated_at = excluded.updated_at`,
		).run(id, userId, title, pinned ? 1 : 0, Date.now());
	}

	deleteThreads(ids: readonly string[]): number {
		let deleted = 0;
		for (let offset = 0; offset < ids.length; offset += 500) {
			const batch = ids.slice(offset, offset + 500);
			if (batch.length === 0) continue;
			const placeholders = batch.map(() => "?").join(", ");
			const result = this.#sql(
				`DELETE FROM threads WHERE id IN (${placeholders})`,
			).run(...batch);
			deleted += Number(result.changes);
		}
		return deleted;
	}

	renameProject(from: string, to: string, userId: string): number {
		const result = this.#sql(
			"UPDATE runs SET project = ? WHERE project = ? AND user_id = ?",
		).run(to, from, userId);
		return Number(result.changes);
	}

	renamePreviewProject(userId: string, from: string, to: string): void {
		this.#sql(
			"UPDATE preview_keys SET project = ? WHERE user_id = ? AND project = ?",
		).run(to, userId, from);
	}

	forgetPreviews(userId: string, project: string): void {
		this.#sql("DELETE FROM preview_keys WHERE user_id = ? AND project = ?").run(
			userId,
			project,
		);
	}

	get(id: string): RunRecord | undefined {
		const row = runRow
			.optional()
			.parse(this.#sql("SELECT * FROM runs WHERE id = ?").get(id));
		return row ? toRecord(row) : undefined;
	}

	memories(ids: readonly string[]): ReadonlyMap<string, RenderingEvent> {
		const found = new Map<string, RenderingEvent>();
		for (let offset = 0; offset < ids.length; offset += 500) {
			const batch = ids.slice(offset, offset + 500);
			const placeholders = batch.map(() => "?").join(", ");
			const rows = z
				.object({ run_id: z.string(), payload: z.string() })
				.array()
				.parse(
					this.#sql(
						`SELECT run_id, payload FROM events WHERE run_id IN (${placeholders}) AND seq < 10 AND type = 'run:memory' ORDER BY run_id, seq`,
					).all(...batch),
				);
			for (const row of rows) {
				if (found.has(row.run_id)) continue;
				found.set(row.run_id, JSON.parse(row.payload) as RenderingEvent);
			}
		}
		return found;
	}

	events(id: string, limit = 500): readonly RenderingEvent[] {
		const rows = payloadRow
			.array()
			.parse(
				this.#sql(
					"SELECT payload FROM events WHERE run_id = ? ORDER BY seq ASC LIMIT ?",
				).all(id, limit),
			);
		// Payloads are written by `appendEvent` from this type; the parse here is the JSON boundary.
		return rows.map((row) => JSON.parse(row.payload) as RenderingEvent);
	}

	eventsSince(
		id: string,
		afterSeq: number,
		limit = 1000,
	): readonly StoredEvent[] {
		const rows = seqRow
			.array()
			.parse(
				this.#sql(
					"SELECT seq, payload FROM events WHERE run_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?",
				).all(id, afterSeq, limit),
			);
		return rows.map((row) => ({
			seq: row.seq,
			event: JSON.parse(row.payload) as RenderingEvent,
		}));
	}

	owner(runId: string): string | null {
		const row = this.#sql("SELECT owner FROM runs WHERE id = ?").get(runId) as
			| { owner: string | null }
			| undefined;
		return row?.owner ?? null;
	}

	claim(runId: string, owner: string, leaseMs: number, now: number): boolean {
		const result = this.#sql(
			`UPDATE runs SET owner = ?, lease_until = ?
         WHERE id = ?
           AND status IN ('queued', 'running', 'paused')
           AND (owner IS NULL OR owner = ? OR lease_until < ?)
           AND NOT EXISTS (
             SELECT 1 FROM runs AS other
             WHERE other.user_id = runs.user_id
               AND other.project = runs.project
               AND other.id <> runs.id
               AND other.owner IS NOT NULL
               AND other.lease_until >= ?
               AND other.status IN ('queued', 'running', 'paused')
           )`,
		).run(owner, now + leaseMs, runId, owner, now, now);
		return result.changes > 0;
	}

	heartbeat(
		runId: string,
		owner: string,
		leaseMs: number,
		now: number,
	): { readonly alive: boolean; readonly cancelRequested: boolean } {
		const result = this.#sql(
			"UPDATE runs SET lease_until = ? WHERE id = ? AND owner = ?",
		).run(now + leaseMs, runId, owner);
		if (result.changes === 0) return { alive: false, cancelRequested: false };
		const row = cancelRow.parse(
			this.#sql("SELECT cancel_requested FROM runs WHERE id = ?").get(runId),
		);
		return { alive: true, cancelRequested: row.cancel_requested === 1 };
	}

	release(runId: string, owner: string): void {
		this.#sql(
			"UPDATE runs SET owner = NULL, lease_until = NULL WHERE id = ? AND owner = ?",
		).run(runId, owner);
	}

	reapExpired(
		now: number,
		exceptOwner: string,
		error: string,
		graceMs: number,
	): readonly string[] {
		const reaped = idRow.array().parse(
			this.#sql(
				`UPDATE runs SET status = 'failed', ended_at = ?, error = ?,
               owner = NULL, lease_until = NULL
             WHERE status IN ('queued', 'running', 'paused')
               AND owner IS NOT NULL AND owner <> ? AND lease_until < ?
             RETURNING id`,
			).all(now, error, exceptOwner, now),
		);
		// A worker killed between create() and claim() leaves an ownerless row that no heartbeat
		// can ever recover. It is only an orphan when nothing live holds its project: otherwise it
		// is a normal queued run waiting its turn.
		const orphans = idRow.array().parse(
			this.#sql(
				`UPDATE runs SET status = 'failed', ended_at = ?, error = ?,
               owner = NULL, lease_until = NULL
             WHERE status IN ('queued', 'running')
               AND owner IS NULL AND started_at < ?
               AND NOT EXISTS (
                 SELECT 1 FROM runs AS live
                 WHERE live.user_id = runs.user_id
                   AND live.project = runs.project
                   AND live.id <> runs.id
                   AND (live.status = 'paused' OR (live.owner IS NOT NULL AND live.lease_until >= ?))
               )
             RETURNING id`,
			).all(now, error, now - graceMs, now),
		);
		return [...reaped, ...orphans].map((row) => row.id);
	}

	lastQuestion(
		runId: string,
	): { readonly formId: string; readonly form: QuestionForm } | undefined {
		const rows = payloadRow
			.array()
			.parse(
				this.#sql(
					"SELECT payload FROM events WHERE run_id = ? AND type = 'question:asked' ORDER BY seq DESC LIMIT 20",
				).all(runId),
			);
		for (const row of rows) {
			const event = JSON.parse(row.payload) as QuestionEvent;
			if (event.form === undefined) continue;
			return {
				formId: event.formId,
				form: {
					id: event.form,
					title: event.title,
					questions: event.questions,
				},
			};
		}
		return undefined;
	}

	answerTo(runId: string, formId: string): Answers | undefined {
		const rows = payloadRow
			.array()
			.parse(
				this.#sql(
					"SELECT payload FROM events WHERE run_id = ? AND type = 'question:answered' ORDER BY seq DESC LIMIT 20",
				).all(runId),
			);
		for (const row of rows) {
			const event = JSON.parse(row.payload) as AnswerEvent;
			if (event.formId === formId) return event.answers;
		}
		return undefined;
	}

	requestCancel(runId: string): void {
		this.#sql(
			"UPDATE runs SET cancel_requested = 1 WHERE id = ? AND status IN ('queued', 'running', 'paused')",
		).run(runId);
	}

	cancelRequested(runId: string): boolean {
		const row = this.#sql("SELECT cancel_requested FROM runs WHERE id = ?").get(
			runId,
		);
		return row === undefined
			? false
			: cancelRow.parse(row).cancel_requested === 1;
	}

	artifacts(id: string): readonly ArtifactRecord[] {
		return artifactRow
			.array()
			.parse(
				this.#sql(
					"SELECT name, kind, bytes, path FROM artifacts WHERE run_id = ? ORDER BY name",
				).all(id),
			);
	}

	journal(id: string): unknown {
		return this.#journal(id);
	}

	saveJournal(id: string, journal: unknown): void {
		const result = this.#sql("UPDATE runs SET journal = ? WHERE id = ?").run(
			JSON.stringify(journal),
			id,
		);
		if (Number(result.changes) === 0)
			throw new Error(`任务 ${id} 不存在，无法保存执行快照`);
	}

	eventCount(runId: string): number {
		const row = z
			.object({ count: z.number() })
			.parse(
				this.#sql("SELECT COUNT(*) AS count FROM events WHERE run_id = ?").get(
					runId,
				),
			);
		return row.count;
	}

	rememberPreview(key: string, userId: string, project: string): void {
		this.#sql(
			"INSERT INTO preview_keys (key, user_id, project, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET user_id = excluded.user_id, project = excluded.project",
		).run(key, userId, project, Date.now());
	}

	previewOwner(key: string): { userId: string; project: string } | undefined {
		const row = z
			.object({ user_id: z.string(), project: z.string() })
			.optional()
			.parse(
				this.#sql(
					"SELECT user_id, project FROM preview_keys WHERE key = ?",
				).get(key),
			);
		return row ? { userId: row.user_id, project: row.project } : undefined;
	}

	#journal(id: string): unknown {
		const row = z
			.object({ journal: z.string().nullable() })
			.optional()
			.parse(this.#sql("SELECT journal FROM runs WHERE id = ?").get(id));
		if (row === undefined || row.journal === null) return undefined;
		return JSON.parse(row.journal);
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
		userId: row.user_id,
		workflow: row.workflow,
		input: row.input,
		status: row.status,
		startedAt: row.started_at,
		endedAt: row.ended_at,
		durationMs: row.duration_ms,
		error: row.error,
		summary,
	};
}
