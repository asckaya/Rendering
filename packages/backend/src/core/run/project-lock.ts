/**
 * Project-level mutual exclusion.
 *
 * Concurrent runs in one project directory trample each other: the ledger is overwritten by the later run,
 * `dist/index.html` is interleaved between two agents, artifacts mix. Calls queue in-process,
 * and a later caller gets an explicit "already running" error instead of quietly corrupting the run.
 */
const queues = new Map<string, Promise<unknown>>();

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
	const previous = queues.get(project) ?? Promise.resolve();
	const current = previous.then(task, task);

	const tail = current.then(
		() => undefined,
		() => undefined,
	);
	queues.set(project, tail);

	try {
		return await current;
	} finally {
		// Only the last waiter cleans up, so a later holder's lock is never deleted.
		if (queues.get(project) === tail) queues.delete(project);
	}
}

/** Check whether something is running without queueing; for "is it busy" questions. */
export function isProjectBusy(project: string): boolean {
	return queues.has(project);
}
