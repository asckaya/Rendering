import type { RenderingEvent } from "./event-bus.ts";
import type { Answers, QuestionForm } from "./questions.ts";
import type { ActiveRun } from "./run-views.ts";
import type { RunUsage } from "./usage.ts";

export type RunStatus =
	/** Queued: the project already has a run, waiting for the lock. */
	| "queued"
	| "running"
	| "paused"
	| "done"
	/** The run failed; artifacts may still exist (see the salvage note in report.md). */
	| "failed"
	/** User cancellation: not a failure, no salvage, and excluded from failure rates. */
	| "cancelled";

export interface RunSummary {
	readonly pass: number;
	readonly warn: number;
	readonly fail: number;
}

export interface RunRecord {
	readonly id: string;
	readonly threadId?: string;
	readonly threadInput?: string;
	/** User-set thread title; absent means the first input is still the title. */
	readonly threadTitle?: string;
	readonly threadPinned?: boolean;
	readonly project: string;
	/** Owner id: one user's runs and projects are invisible to the others. */
	readonly userId: string;
	readonly workflow: string;
	readonly input: string;
	readonly status: RunStatus;
	readonly startedAt: number;
	readonly endedAt: number | null;
	readonly durationMs: number | null;
	readonly error: string | null;
	readonly summary: RunSummary | null;
	/** Aggregated token usage over every recorded model call; absent before the first call. */
	readonly usage?: RunUsage;
}

/** One stored event with its position in the run's stream, used for replay after a reconnect. */
export interface StoredEvent {
	readonly seq: number;
	readonly event: RenderingEvent;
}

export interface ArtifactRecord {
	readonly name: string;
	readonly kind: string;
	readonly bytes: number;
	readonly path: string;
}

/**
 * History port.
 *
 * SQLite implements it here; another backend only has to implement this interface, with no
 * service-layer change.
 */
export interface RunStore {
	create(input: {
		id: string;
		project: string;
		userId?: string;
		workflow: string;
		input: string;
		startedAt: number;
		/** Queued from the start because the project already had a run. */
		status?: RunStatus;
	}): void;
	/** A process-wide slot is full: the run is waiting before any project work starts. */
	markQueued(runId: string): void;
	/** Queueing ended and the run really started. */
	markRunning(runId: string): void;
	pause(runId: string): void;
	/** Append an event and return its position in the run, so a live stream can carry `id:`. */
	appendEvent(runId: string, event: RenderingEvent): number;
	/** Cheap counter for ids and progress; never loads the transcript. */
	eventCount(runId: string): number;
	addArtifacts(runId: string, artifacts: readonly ArtifactRecord[]): void;
	finish(
		runId: string,
		input: { endedAt: number; durationMs: number; summary: RunSummary },
	): void;
	/** Returns false when the run already reached a terminal state; the transition happens once. */
	fail(runId: string, input: { endedAt: number; error: string }): boolean;
	/** User cancellation: separate from failed, so history distinguishes them at a glance. */
	cancel(runId: string, input: { endedAt: number; error: string }): boolean;
	list(
		limit: number,
		filter?: { readonly project?: string; readonly userId?: string },
	): readonly RunRecord[];
	/**
	 * Runs a restarted worker may pick up: its own leased runs, plus paused runs whose owner
	 * released the lease. Claiming is atomic, so two workers can never both take one.
	 */
	recoverable(owner: string, limit: number): readonly RunRecord[];
	/** Number of runs in one project, for precise deletion. */
	countByProject(project: string, userId?: string): number;
	/** Run counts per project for one user, so listing projects stays one query. */
	countsByProject(userId: string): ReadonlyMap<string, number>;
	deleteByProject(project: string, userId?: string): number;
	/** Delete exactly these runs; cascades remove their events and artifacts. */
	deleteRuns(ids: readonly string[]): number;
	/** Thread metadata keyed by the thread root run id. */
	threads(
		ids: readonly string[],
		userId: string,
	): ReadonlyMap<string, { title: string | null; pinned: boolean }>;
	setThread(
		id: string,
		userId: string,
		patch: { title?: string | null; pinned?: boolean },
	): void;
	deleteThreads(ids: readonly string[]): number;
	/** Rename a project across its runs and preview keys. */
	renameProject(from: string, to: string, userId: string): number;
	renamePreviewProject(userId: string, from: string, to: string): void;
	forgetPreviews(userId: string, project: string): void;
	get(id: string): RunRecord | undefined;
	/** The first `run:memory` event of each run, which carries its thread identity. */
	memories(ids: readonly string[]): ReadonlyMap<string, RenderingEvent>;
	events(id: string, limit?: number): readonly RenderingEvent[];
	/** Events after `afterSeq`, for SSE replay and for a worker that took over a run. */
	eventsSince(
		id: string,
		afterSeq: number,
		limit?: number,
	): readonly StoredEvent[];
	artifacts(id: string): readonly ArtifactRecord[];
	/**
	 * The execution snapshot of a run that paused or was interrupted. Opaque JSON: the journal
	 * schema belongs to the application service, the store only guarantees one durable value.
	 */
	journal(id: string): unknown;
	saveJournal(id: string, journal: unknown): void;
	/** Resolves a preview host back to its owner; written when a project manifest is served. */
	rememberPreview(key: string, userId: string, project: string): void;
	previewOwner(key: string): { userId: string; project: string } | undefined;
	close(): void;

	/**
	 * Take a run for this worker. Fails when another worker holds a live lease or when
	 * the run's project is already executing somewhere else: project directories and
	 * ledgers have one writer.
	 */
	/** The worker that currently holds the lease, if any. */
	owner(runId: string): string | null;
	leasedRuns(now: number, userId?: string): readonly ActiveRun[];
	claim(runId: string, owner: string, leaseMs: number, now: number): boolean;
	/** Renew the lease and report a cancellation requested by another process. */
	heartbeat(
		runId: string,
		owner: string,
		leaseMs: number,
		now: number,
	): { readonly alive: boolean; readonly cancelRequested: boolean };
	/** Drop ownership without changing the run's status (graceful shutdown). */
	release(runId: string, owner: string): void;
	/**
	 * Mark runs whose owner stopped heartbeating as failed and return their ids.
	 * `exceptOwner` is the caller's own id: a worker never reaps its own runs.
	 * Ownerless runs older than `graceMs` are also failed when nothing live blocks their project.
	 */
	reapExpired(
		now: number,
		exceptOwner: string,
		error: string,
		graceMs: number,
	): readonly string[];
	/** Only the open form can accept answers from another worker. */
	pendingQuestion(
		runId: string,
	): { readonly formId: string; readonly form: QuestionForm } | undefined;
	/** An answer already recorded by another worker; the owning worker polls this. */
	answerTo(runId: string, formId: string): Answers | undefined;
	/** Cross-process cancellation: the owner polls this through its heartbeat. */
	requestCancel(runId: string): void;
	cancelRequested(runId: string): boolean;
}
