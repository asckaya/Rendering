import { setTimeout as delay } from "node:timers/promises";
import type { RunStatus, RunStore } from "./run-store.ts";

/** A lease survives a slow model call or a paused question, and still expires quickly after a crash. */
export const LEASE_MS = 30_000;
export const HEARTBEAT_MS = 5_000;
const RETRY_MS = 250;
/** Statuses a claim can still take over; anything else means the run already settled. */
const LIVE: readonly RunStatus[] = ["queued", "running", "paused"];

/**
 * Wait until this worker owns the run.
 *
 * Ownership is a database lease, not process state: several workers share one database,
 * and only the lease holder may write the run's workspace. Claiming also waits for the
 * run's project to be free, because the ledger and `dist/` have one writer.
 */
export async function claimRun(input: {
	readonly store: RunStore;
	readonly id: string;
	readonly owner: string;
	readonly signal: AbortSignal;
}): Promise<"claimed" | "cancelled" | "ended"> {
	for (;;) {
		if (input.store.claim(input.id, input.owner, LEASE_MS, Date.now()))
			return "claimed";
		if (input.store.cancelRequested(input.id)) return "cancelled";
		// A run that reached a terminal state while we waited will never become claimable:
		// returning here is what keeps a losing resume from spinning on the project lock forever.
		const record = input.store.get(input.id);
		if (record === undefined || !LIVE.includes(record.status)) return "ended";
		input.signal.throwIfAborted();
		// Rejects with the abort reason; a cancelled run and a lost lease are different errors.
		await delay(RETRY_MS, undefined, { signal: input.signal });
	}
}
