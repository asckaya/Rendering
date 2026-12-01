import cluster from "node:cluster";
import { availableParallelism } from "node:os";
import { createLogger } from "../../utils/log.ts";

const log = createLogger("cluster");

/**
 * How many worker processes to run.
 *
 * The workload is I/O bound, so more workers than cores buys nothing; half the cores keeps the
 * machine responsive while a browser check bursts. `RENDERING_WORKERS` overrides.
 */
export function workerCount(configured: number | undefined): number {
	if (configured !== undefined && Number.isFinite(configured))
		return Math.max(1, Math.floor(configured));
	const raw = Number(process.env.RENDERING_WORKERS);
	if (Number.isFinite(raw) && raw > 0) return Math.floor(raw);
	return Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
}

/**
 * Primary process for a single-machine cluster.
 *
 * Each slot keeps a stable `RENDERING_WORKER_ID` (`<base>-<slot>`), so a restarted worker reclaims
 * the runs whose lease it still holds instead of waiting for another worker to fail them. The
 * base defaults to the port: two servers on one host share the database but must not share ids,
 * or each would "reclaim" the other's live runs.
 */
export function startCluster(count: number, base: string): void {
	let stopping = false;
	const slots = new Map<number, number>();
	const startedAt = new Map<number, number>();
	const attempts = new Map<number, number>();
	const spawn = (slot: number) => {
		const worker = cluster.fork({
			RENDERING_WORKER_ID: `${base}-${slot}`,
			RENDERING_WORKERS: String(count),
		});
		slots.set(worker.id, slot);
		startedAt.set(worker.id, Date.now());
	};

	for (let slot = 0; slot < count; slot += 1) spawn(slot);
	log.info("cluster started", { workers: count });

	cluster.on("exit", (worker, code, signal) => {
		const slot = slots.get(worker.id);
		if (slot === undefined) return;
		const uptime = Date.now() - (startedAt.get(worker.id) ?? 0);
		slots.delete(worker.id);
		startedAt.delete(worker.id);
		if (stopping) return;
		// A crash loop must not become a fork bomb: back off per slot and reset after a healthy run.
		const attempt = uptime > 60_000 ? 0 : (attempts.get(slot) ?? 0) + 1;
		attempts.set(slot, attempt);
		const wait = attempt === 0 ? 0 : Math.min(30_000, 500 * 2 ** (attempt - 1));
		log.warn("worker exited, restarting", { slot, code, signal, wait });
		setTimeout(() => {
			if (!stopping) spawn(slot);
		}, wait);
	});

	const stop = () => {
		if (stopping) return;
		stopping = true;
		log.info("cluster stopping");
		for (const worker of Object.values(cluster.workers ?? {})) worker?.kill();
	};
	process.on("SIGINT", stop);
	process.on("SIGTERM", stop);
}
