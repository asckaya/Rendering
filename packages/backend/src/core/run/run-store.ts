import type { RenderingEvent } from "./event-bus.ts";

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
	readonly project: string;
	readonly workflow: string;
	readonly input: string;
	readonly status: RunStatus;
	readonly startedAt: number;
	readonly endedAt: number | null;
	readonly durationMs: number | null;
	readonly error: string | null;
	readonly summary: RunSummary | null;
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
 * Today it is SQLite; moving to Postgres or a remote service later
 * only requires implementing this interface, with no service-layer change.
 */
export interface RunStore {
	create(input: {
		id: string;
		project: string;
		workflow: string;
		input: string;
		startedAt: number;
		/** Queued from the start because the project already had a run. */
		status?: RunStatus;
	}): void;
	/** Queueing ended and the run really started. */
	markRunning(runId: string): void;
	pause(runId: string): void;
	appendEvent(runId: string, event: RenderingEvent): void;
	addArtifacts(runId: string, artifacts: readonly ArtifactRecord[]): void;
	finish(
		runId: string,
		input: { endedAt: number; durationMs: number; summary: RunSummary },
	): void;
	fail(runId: string, input: { endedAt: number; error: string }): void;
	/** User cancellation: separate from failed, so history distinguishes them at a glance. */
	cancel(runId: string, input: { endedAt: number; error: string }): void;
	list(limit: number, project?: string): readonly RunRecord[];
	/** Number of runs in one project, for precise deletion. */
	countByProject(project: string): number;
	deleteByProject(project: string): number;
	get(id: string): RunRecord | undefined;
	events(id: string, limit?: number): readonly RenderingEvent[];
	artifacts(id: string): readonly ArtifactRecord[];
	/** Keep only the most recent `keep` runs; returns how many were deleted. */
	prune(keep: number): number;
	close(): void;
}
