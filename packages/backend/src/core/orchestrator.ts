import { mkdir } from "node:fs/promises";
import { join } from "node:path";

/**
 * Orchestration interface.
 *
 * What can run in parallel, what must be serialised and whether to delegate is a strategy question,
 * not something to hard-code in a workflow — changing strategy should not change the workflow.
 */
export interface AgentTask {
	readonly role: string;
	readonly title: string;
	/** The real executor; returns that role's output. */
	run(context: TaskContext): Promise<string>;
}

export interface TaskContext {
	/** Task-specific working directory (isolated in delegate mode). */
	readonly cwd: string;
	readonly emit: (text: string) => void;
}

export interface Orchestrator {
	readonly id: string;
	readonly title: string;
	execute(
		tasks: readonly AgentTask[],
		options: {
			readonly workspace: string;
			readonly emit: (text: string) => void;
		},
	): Promise<Readonly<Record<string, string>>>;
}

/** Parallel: independent tasks run together, which is the fastest. */
const parallelOrchestrator: Orchestrator = {
	id: "parallel",
	title: "并行",
	async execute(tasks, { workspace, emit }) {
		const entries = await Promise.all(
			tasks.map(async (task) => {
				const value = await task.run({
					cwd: workspace,
					emit: (text) => emit(`[${task.role}] ${text}`),
				});
				return [task.role, value] as const;
			}),
		);
		return Object.fromEntries(entries);
	},
};

/** Sequential: each step reads the previous result, used when they share one project. */
const sequentialOrchestrator: Orchestrator = {
	id: "sequential",
	title: "串行",
	async execute(tasks, { workspace, emit }) {
		const result: Record<string, string> = {};
		for (const task of tasks) {
			result[task.role] = await task.run({
				cwd: workspace,
				emit: (text) => emit(`[${task.role}] ${text}`),
			});
		}
		return result;
	},
};

/**
 * Delegate: each expert works in its own directory and artifacts merge back at the end.
 *
 * Suits cases where drafts must stay hidden until the merge,
 * and isolates write conflicts for free.
 */
const delegateOrchestrator: Orchestrator = {
	id: "delegate",
	title: "子代理",
	async execute(tasks, { workspace, emit }) {
		const entries = await Promise.all(
			tasks.map(async (task) => {
				const cwd = join(workspace, ".subagents", task.role);
				await mkdir(cwd, { recursive: true });
				emit(`[${task.role}] 派出子代理，工作目录 ${cwd}`);

				const value = await task.run({
					cwd,
					emit: (text) => emit(`[${task.role}] ${text}`),
				});
				return [task.role, value] as const;
			}),
		);
		return Object.fromEntries(entries);
	},
};

export const ORCHESTRATORS: readonly Orchestrator[] = [
	parallelOrchestrator,
	sequentialOrchestrator,
	delegateOrchestrator,
];

export function resolveOrchestrator(id: string): Orchestrator {
	return ORCHESTRATORS.find((item) => item.id === id) ?? parallelOrchestrator;
}
