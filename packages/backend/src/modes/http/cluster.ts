import { capacity } from "../../core/capacity.ts";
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
	return capacity().workers;
}

/** Re-run the current entry (source or compiled executable) for a worker slot. */
function workerCommand(): string[] {
	const args = process.argv.slice(2);
	const embedded = Bun.main.startsWith("/$bunfs/");
	return embedded
		? [process.execPath, ...args]
		: [process.execPath, Bun.main, ...args];
}

interface Worker {
	readonly proc: ReturnType<typeof Bun.spawn>;
	readonly startedAt: number;
}

/**
 * Primary process for a single-machine worker pool.
 *
 * Each slot keeps a stable `RENDERING_WORKER_ID` (`<base>-<slot>`), so a restarted worker reclaims
 * the runs whose lease it still holds instead of waiting for another worker to fail them. The
 * base defaults to the port: two servers on one host share the database but must not share ids,
 * or each would "reclaim" the other's live runs.
 */
export function startCluster(count: number, base: string): void {
	let stopping = false;
	const workers = new Map<number, Worker>();
	const attempts = new Map<number, number>();

	const spawn = (slot: number): void => {
		const proc = Bun.spawn({
			cmd: workerCommand(),
			cwd: process.cwd(),
			env: {
				...process.env,
				RENDERING_WORKER_ID: `${base}-${slot}`,
				RENDERING_WORKERS: String(count),
				RENDERING_CLUSTER_CHILD: "1",
			},
			stdin: "inherit",
			stdout: "inherit",
			stderr: "inherit",
		});
		const worker: Worker = { proc, startedAt: Date.now() };
		workers.set(slot, worker);
		void proc.exited.then((code) => {
			if (workers.get(slot)?.proc !== proc) return;
			workers.delete(slot);
			if (stopping) return;
			const uptime = Date.now() - worker.startedAt;
			// A crash loop must not become a fork bomb: back off per slot and reset after a healthy run.
			const attempt = uptime > 60_000 ? 0 : (attempts.get(slot) ?? 0) + 1;
			attempts.set(slot, attempt);
			const wait =
				attempt === 0 ? 0 : Math.min(30_000, 500 * 2 ** (attempt - 1));
			log.warn("worker exited, restarting", { slot, code, wait });
			setTimeout(() => {
				if (!stopping) spawn(slot);
			}, wait);
		});
	};

	for (let slot = 0; slot < count; slot += 1) spawn(slot);
	log.info("started", { workers: count });

	const stop = (signal: NodeJS.Signals): void => {
		if (stopping) return;
		stopping = true;
		log.info("stopping", { signal });
		const children = [...workers.values()];
		for (const { proc } of children) proc.kill();
		void Promise.allSettled(children.map(({ proc }) => proc.exited)).then(() =>
			process.exit(0),
		);
	};
	process.once("SIGINT", () => stop("SIGINT"));
	process.once("SIGTERM", () => stop("SIGTERM"));
}
