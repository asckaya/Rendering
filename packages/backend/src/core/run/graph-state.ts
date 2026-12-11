import { resolve } from "node:path";
import type { TraceEntry } from "./trace.ts";
import type { Workflow } from "./workflow.ts";
export interface StateChange {
	path: string[];
	value?: unknown;
	remove?: boolean;
}
export interface NodeOutput {
	changes: StateChange[];
	trace?: TraceEntry;
}
export function stateChanges(
	before: unknown,
	after: unknown,
	path: string[] = [],
): StateChange[] {
	if (Object.is(before, after)) return [];
	if (plain(before) && plain(after)) {
		const changes: StateChange[] = [];
		for (const key of new Set([
			...Object.keys(before),
			...Object.keys(after),
		])) {
			if (["__proto__", "constructor", "prototype"].includes(key))
				throw new Error("任务状态包含不允许的字段");
			if (!Object.hasOwn(after, key))
				changes.push({ path: [...path, key], remove: true });
			else
				changes.push(...stateChanges(before[key], after[key], [...path, key]));
		}
		return changes;
	}
	return JSON.stringify(before) === JSON.stringify(after)
		? []
		: [{ path, value: after }];
}
function plain(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function applyChanges<S>(initial: S, changes: readonly StateChange[]): S {
	let value: unknown = structuredClone(initial);
	for (const change of changes) {
		if (!change.path.length) {
			value = structuredClone(change.value);
			continue;
		}
		let cursor = value;
		for (const key of change.path.slice(0, -1)) {
			if (!plain(cursor)) throw new Error("任务状态补丁路径不一致");
			cursor = cursor[key];
		}
		const key = change.path.at(-1);
		if (!plain(cursor) || key === undefined)
			throw new Error("任务状态补丁路径不一致");
		if (change.remove) delete cursor[key];
		else cursor[key] = structuredClone(change.value);
	}
	return value as S;
}
export function graphPlan<S>(workflow: Workflow<S>, workspace: string) {
	const byId = new Map(workflow.steps.map((item) => [item.id, item]));
	if (byId.size !== workflow.steps.length) throw new Error("任务步骤标识重复");
	const dependencies = new Map<string, readonly string[]>();
	for (const [index, item] of workflow.steps.entries()) {
		if ((item.budget?.retries ?? 0) > 0 && !item.retrySafe)
			throw new Error(`步骤 ${item.id} 自动重试必须明确声明幂等安全`);
		const deps =
			item.dependsOn ?? (index ? [workflow.steps[index - 1]?.id ?? ""] : []);
		if (deps.some((id) => !byId.has(id) || id === item.id))
			throw new Error(`步骤 ${item.id} 的依赖不存在或引用自身`);
		dependencies.set(item.id, deps);
	}
	const ordered: string[] = [];
	const remaining = new Set(byId.keys());
	while (remaining.size) {
		const ready = [...remaining].filter((id) =>
			dependencies.get(id)?.every((dep) => ordered.includes(dep)),
		);
		if (!ready.length) throw new Error("任务依赖包含循环，无法调度");
		for (const id of ready) {
			ordered.push(id);
			remaining.delete(id);
		}
	}
	const ancestors = (id: string): Set<string> =>
		new Set(
			(dependencies.get(id) ?? []).flatMap((dep) => [dep, ...ancestors(dep)]),
		);
	const precedes = (a: string, b: string) => ancestors(b).has(a);
	const overlaps = (a: string, b: string) => {
		const normalize = (path: string) => {
			const value = resolve(
				workspace,
				path.replaceAll("\\", "/").split("*")[0] ?? path,
			).replaceAll("\\", "/");
			return process.platform === "win32" ? value.toLowerCase() : value;
		};
		const x = normalize(a),
			y = normalize(b);
		return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
	};
	for (const a of workflow.steps)
		for (const b of workflow.steps) {
			if (a.id >= b.id || precedes(a.id, b.id) || precedes(b.id, a.id))
				continue;
			for (const x of a.resources ?? [])
				for (const y of [...(b.resources ?? []), ...(b.inputs ?? [])])
					if (overlaps(x, y))
						throw new Error(`并行步骤 ${a.id} 与 ${b.id} 写入资源冲突：${x}`);
		}
	for (const a of workflow.steps)
		for (const b of workflow.steps) {
			if (a.id === b.id || precedes(a.id, b.id) || precedes(b.id, a.id))
				continue;
			for (const x of a.resources ?? [])
				for (const y of b.inputs ?? [])
					if (overlaps(x, y))
						throw new Error(`并行步骤 ${a.id} 写入了 ${b.id} 的输入：${x}`);
		}

	const merge = (
		before: Record<string, NodeOutput>,
		updates: Record<string, NodeOutput>,
	) => {
		const { __reset__, ...changes } = updates;
		const combined = { ...(__reset__ ? {} : before), ...changes };
		for (const [a, output] of Object.entries(changes))
			for (const [b, other] of Object.entries(combined)) {
				if (
					a === b ||
					a.startsWith("approval-") ||
					b.startsWith("approval-") ||
					precedes(a, b) ||
					precedes(b, a)
				)
					continue;
				for (const x of output.changes)
					for (const y of other.changes) {
						const common = Math.min(x.path.length, y.path.length);
						if (
							x.path
								.slice(0, common)
								.every((key, index) => key === y.path[index])
						)
							throw new Error(
								`并行步骤 ${a} 与 ${b} 修改了同一任务状态，请增加依赖`,
							);
					}
			}
		return combined;
	};
	return {
		dependencies,
		ordered,
		merge,
		materialize(initial: S, outputs: Record<string, NodeOutput>) {
			let value = structuredClone(initial);
			for (const id of ordered) {
				const approval = outputs[`approval-${id}`];
				if (approval) value = applyChanges(value, approval.changes);
				const output = outputs[id];
				if (output) value = applyChanges(value, output.changes);
			}
			return value;
		},
	};
}
