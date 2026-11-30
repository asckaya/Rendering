import { createSerialQueue } from "../../utils/serial.ts";

/**
 * Project-level mutual exclusion.
 *
 * Concurrent runs in one project directory trample each other: the ledger is overwritten by the later run,
 * `dist/index.html` is interleaved between two agents, artifacts mix. Calls queue in-process,
 * and a later caller gets an explicit "already running" error instead of quietly corrupting the run.
 */
const queue = createSerialQueue();

export class ProjectBusyError extends Error {
	readonly project: string;

	constructor(project: string) {
		super(`项目 ${project} 正在运行中，请等它结束后再试`);
		this.name = "ProjectBusyError";
		this.project = project;
	}
}

/** Run logic while holding the project lock; later calls for the same project queue. */
export async function withProjectLock<T>(
	project: string,
	task: () => Promise<T>,
): Promise<T> {
	return queue.run(project, task);
}

/** Check whether something is running without queueing; for "is it busy" questions. */
export function isProjectBusy(project: string): boolean {
	return queue.busy(project);
}
