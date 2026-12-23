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
import type { TokenUsage } from "./usage.ts";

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
	usage_calls: z.number().nullable(),
	usage_input_tokens: z.number().nullable(),
	usage_output_tokens: z.number().nullable(),
	usage_cache_read_tokens: z.number().nullable(),
	usage_cache_write_tokens: z.number().nullable(),
	usage_cache_write_1h_tokens: z.number().nullable(),
	usage_reasoning_tokens: z.number().nullable(),
	usage_image_output_tokens: z.number().nullable(),
	usage_total_tokens: z.number().nullable(),
	usage_cost_input: z.number().nullable(),
	usage_cost_output: z.number().nullable(),
	usage_cost_cache_read: z.number().nullable(),
	usage_cost_cache_write: z.number().nullable(),
	usage_cost_total: z.number().nullable(),
	usage_cost_provider_reported: z.number().nullable(),
});
type RunRow = z.infer<typeof runRow>;

/** Every RunRecord query joins the roll-up aliases the row schema expects. */
const RUN_SELECT = `
	SELECT r.*,
		u.calls AS usage_calls,
		u.input_tokens AS usage_input_tokens,
		u.output_tokens AS usage_output_tokens,
		u.cache_read_tokens AS usage_cache_read_tokens,
		u.cache_write_tokens AS usage_cache_write_tokens,
		u.cache_write_1h_tokens AS usage_cache_write_1h_tokens,
		u.reasoning_tokens AS usage_reasoning_tokens,
		u.image_output_tokens AS usage_image_output_tokens,
		u.total_tokens AS usage_total_tokens,
		u.cost_input AS usage_cost_input,
		u.cost_output AS usage_cost_output,
		u.cost_cache_read AS usage_cost_cache_read,
		u.cost_cache_write AS usage_cost_cache_write,
		u.cost_total AS usage_cost_total,
		u.cost_provider_reported AS usage_cost_provider_reported
	FROM runs r LEFT JOIN run_usage u ON u.run_id = r.id
`;

interface CallMeta {
	readonly step: string;
	readonly stopReason: string;
	readonly provider?: string;
	readonly model?: string;
}

const artifactRow = z.object({
	name: z.string(),
	kind: z.string(),
	bytes: z.number(),
	path: z.string(),
});
const idRow = z.object({ id: z.string() });
const leasedRow = z.object({
	id: z.string(),
	project: z.string(),
	user_id: z.string(),
	status: z.enum(["queued", "running", "paused"]),
	cancel_requested: z.number(),
});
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
		const at = Date.now();
		const insert = () =>
			z.object({ seq: z.number() }).parse(
				this.#sql(
					`INSERT INTO events (run_id, seq, at, type, payload)
						 VALUES (?, (SELECT COALESCE(MAX(seq), -1) + 1 FROM events WHERE run_id = ?), ?, ?, ?)
						 RETURNING seq`,
				).get(runId, runId, at, event.type, JSON.stringify(event)),
			);
		if (event.type !== "agent:turn") return insert().seq;
		// The event and its token records commit together: a recorded call never exists
		// without its event, and the run roll-up never drifts from the event log.
		this.#db.exec("BEGIN IMMEDIATE");
		try {
			const { seq } = insert();
			this.#storeCall(
				runId,
				seq,
				at,
				{
					step: event.step,
					stopReason: event.stopReason,
					...(event.model === undefined ? {} : { model: event.model }),
					...(event.provider === undefined ? {} : { provider: event.provider }),
				},
				event,
			);
			this.#db.exec("COMMIT");
			return seq;
		} catch (error) {
			this.#db.exec("ROLLBACK");
			throw error;
		}
	}

	#storeCall(
		runId: string,
		seq: number,
		at: number,
		meta: CallMeta,
		usage: TokenUsage,
	): void {
		this.#sql(
			`INSERT OR REPLACE INTO model_calls (
				run_id, seq, at, step, provider, model, stop_reason,
				input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
				cache_write_1h_tokens, reasoning_tokens, image_output_tokens, total_tokens,
				cost_input, cost_output, cost_cache_read, cost_cache_write, cost_total,
				cost_provider_reported
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		).run(
			runId,
			seq,
			at,
			meta.step,
			meta.provider ?? null,
			meta.model ?? null,
			meta.stopReason,
			usage.input,
			usage.output,
			usage.cacheRead,
			usage.cacheWrite,
			usage.cacheWrite1h,
			usage.reasoning,
			usage.imageOutput,
			usage.totalTokens,
			usage.cost?.input ?? null,
			usage.cost?.output ?? null,
			usage.cost?.cacheRead ?? null,
			usage.cost?.cacheWrite ?? null,
			usage.cost?.total ?? null,
			usage.cost === undefined ? null : usage.cost.providerReported ? 1 : 0,
		);
		const costInput = usage.cost?.input ?? null;
		const costOutput = usage.cost?.output ?? null;
		const costCacheRead = usage.cost?.cacheRead ?? null;
		const costCacheWrite = usage.cost?.cacheWrite ?? null;
		const costTotal = usage.cost?.total ?? null;
		const costProvider =
			usage.cost === undefined ? null : usage.cost.providerReported ? 1 : 0;
		this.#sql(
			`INSERT INTO run_usage (
				run_id, calls, input_tokens, output_tokens, cache_read_tokens,
				cache_write_tokens, cache_write_1h_tokens, reasoning_tokens,
				image_output_tokens, total_tokens, cost_input, cost_output,
				cost_cache_read, cost_cache_write, cost_total, cost_provider_reported
			) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(run_id) DO UPDATE SET
				calls = calls + 1,
				input_tokens = input_tokens + excluded.input_tokens,
				output_tokens = output_tokens + excluded.output_tokens,
				cache_read_tokens = cache_read_tokens + excluded.cache_read_tokens,
				cache_write_tokens = cache_write_tokens + excluded.cache_write_tokens,
				cache_write_1h_tokens = cache_write_1h_tokens + excluded.cache_write_1h_tokens,
				reasoning_tokens = reasoning_tokens + excluded.reasoning_tokens,
				image_output_tokens = image_output_tokens + excluded.image_output_tokens,
				total_tokens = total_tokens + excluded.total_tokens,
				cost_input = CASE WHEN cost_input IS NULL OR excluded.cost_input IS NULL THEN NULL ELSE cost_input + excluded.cost_input END,
				cost_output = CASE WHEN cost_output IS NULL OR excluded.cost_output IS NULL THEN NULL ELSE cost_output + excluded.cost_output END,
				cost_cache_read = CASE WHEN cost_cache_read IS NULL OR excluded.cost_cache_read IS NULL THEN NULL ELSE cost_cache_read + excluded.cost_cache_read END,
				cost_cache_write = CASE WHEN cost_cache_write IS NULL OR excluded.cost_cache_write IS NULL THEN NULL ELSE cost_cache_write + excluded.cost_cache_write END,
				cost_total = CASE WHEN cost_total IS NULL OR excluded.cost_total IS NULL THEN NULL ELSE cost_total + excluded.cost_total END,
				cost_provider_reported = CASE
					WHEN cost_total IS NULL OR excluded.cost_total IS NULL THEN NULL
					WHEN cost_provider_reported = 1 AND excluded.cost_provider_reported = 1 THEN 1
					ELSE 0
				END`,
		).run(
			runId,
			usage.input,
			usage.output,
			usage.cacheRead,
			usage.cacheWrite,
			usage.cacheWrite1h,
			usage.reasoning,
			usage.imageOutput,
			usage.totalTokens,
			costInput,
			costOutput,
			costCacheRead,
			costCacheWrite,
			costTotal,
			costProvider,
		);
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
			clauses.push("r.project = ?");
			values.push(filter.project);
		}
		if (filter.userId !== undefined) {
			clauses.push("r.user_id = ?");
			values.push(filter.userId);
		}
		const where = clauses.length === 0 ? "" : `WHERE ${clauses.join(" AND ")}`;
		const rows = this.#sql(
			`${RUN_SELECT} ${where} ORDER BY r.started_at DESC LIMIT ?`,
		).all(...values, limit);
		return runRow.array().parse(rows).map(toRecord);
	}

	recoverable(owner: string, limit: number): readonly RunRecord[] {
		const rows = this.#sql(
			`${RUN_SELECT}
         WHERE r.status IN ('queued', 'running', 'paused')
           AND (r.owner = ? OR (r.owner IS NULL AND r.status = 'paused'))
         ORDER BY r.started_at DESC LIMIT ?`,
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
			.parse(this.#sql(`${RUN_SELECT} WHERE r.id = ?`).get(id));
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

	leasedRuns(now: number, userId?: string) {
		const rows = this.#sql(`
			SELECT id, project, user_id, status, cancel_requested FROM runs
			WHERE status IN ('queued', 'running', 'paused')
				AND owner IS NOT NULL AND lease_until >= ?
				AND (? IS NULL OR user_id = ?)
			ORDER BY started_at
		`).all(now, userId ?? null, userId ?? null);
		return leasedRow
			.array()
			.parse(rows)
			.map((row) => ({
				id: row.id,
				project: row.project,
				userId: row.user_id,
				status: row.status,
				cancelRequested: row.cancel_requested !== 0,
			}));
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

	pendingQuestion(
		runId: string,
	): { readonly formId: string; readonly form: QuestionForm } | undefined {
		const row = this.#sql(`SELECT payload FROM events WHERE run_id = ?
 AND type IN ('question:asked','question:skipped','question:answered') ORDER BY seq DESC LIMIT 1`).get(
			runId,
		);
		if (!row) return;
		const event = JSON.parse(payloadRow.parse(row).payload) as RenderingEvent;
		if (event.type !== "question:asked") return;
		return {
			formId: event.formId,
			form: { id: event.form, title: event.title, questions: event.questions },
		};
	}

	answerTo(runId: string, formId: string): Answers | undefined {
		const row =
			this.#sql(`SELECT payload FROM events WHERE run_id = ? AND type = 'question:answered'
 AND json_extract(payload,'$.formId') = ? ORDER BY seq DESC LIMIT 1`).get(
				runId,
				formId,
			);
		if (!row) return;
		const event = JSON.parse(payloadRow.parse(row).payload) as Extract<
			RenderingEvent,
			{ type: "question:answered" }
		>;
		return event.answers;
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
	const usage =
		row.usage_calls === null
			? undefined
			: {
					calls: row.usage_calls,
					input: row.usage_input_tokens ?? 0,
					output: row.usage_output_tokens ?? 0,
					cacheRead: row.usage_cache_read_tokens ?? 0,
					cacheWrite: row.usage_cache_write_tokens ?? 0,
					cacheWrite1h: row.usage_cache_write_1h_tokens ?? 0,
					reasoning: row.usage_reasoning_tokens ?? 0,
					imageOutput: row.usage_image_output_tokens ?? 0,
					totalTokens: row.usage_total_tokens ?? 0,
					...(row.usage_cost_total === null
						? {}
						: {
								cost: {
									input: row.usage_cost_input ?? 0,
									output: row.usage_cost_output ?? 0,
									cacheRead: row.usage_cost_cache_read ?? 0,
									cacheWrite: row.usage_cost_cache_write ?? 0,
									total: row.usage_cost_total,
									providerReported: row.usage_cost_provider_reported === 1,
								},
							}),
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
		...(usage === undefined ? {} : { usage }),
	};
}
