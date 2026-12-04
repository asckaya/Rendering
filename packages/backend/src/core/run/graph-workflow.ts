import { randomUUID } from "node:crypto";
import {
	Annotation,
	Command,
	END,
	interrupt,
	MemorySaver,
	START,
	StateGraph,
} from "@langchain/langgraph";
import pLimit from "p-limit";
import { z } from "zod";
import { stableJson } from "../infra/stable-json.ts";
import { ExternalServiceError, RenderingError } from "./errors.ts";
import { graphPlan, type NodeOutput, stateChanges } from "./graph-state.ts";
import type { QuestionForm } from "./questions.ts";
import {
	createExecution,
	executeStep,
	type RunOptions,
	type RunResult,
	type Workflow,
} from "./workflow.ts";
import type { Step } from "./workflow-step.ts";

export class WorkflowPaused extends RenderingError {
	readonly form: QuestionForm;
	readonly preview:
		| {
				artifacts: readonly import("./artifacts.ts").Artifact[];
				directory?: string;
				entry?: string;
		  }
		| undefined;
	constructor(
		form: QuestionForm,
		preview?: {
			artifacts: readonly import("./artifacts.ts").Artifact[];
			directory?: string;
			entry?: string;
		},
	) {
		super("任务等待人工确认；检查点已保存", "WORKFLOW_PAUSED");
		this.form = form;
		this.preview = preview;
	}
}
export class NodeBudgetExceeded extends RenderingError {
	readonly step: string;
	constructor(step: string, message: string) {
		super(`步骤 ${step}：${message}`, "NODE_BUDGET_EXCEEDED");
		this.step = step;
	}
}
export async function runGraphWorkflow<S>(
	workflow: Workflow<S>,
	options: RunOptions,
): Promise<RunResult<S>> {
	const execution = createExecution(workflow, options);
	const plan = graphPlan(workflow, execution.workspace);
	const limit = pLimit(workflow.concurrency ?? 3);
	const schema = Annotation.Root({
		initial: Annotation<S>(),
		outputs: Annotation<Record<string, NodeOutput>>({
			reducer: plan.merge,
			default: () => ({}),
		}),
		identity: Annotation<string>(),
		amendment: Annotation<string>(),
	});
	type State = typeof schema.State;
	const builder = new StateGraph<
		typeof schema.spec,
		State,
		typeof schema.Update,
		string
	>(schema);
	const names = new Map(
		workflow.steps.map((item, index) => [item.id, `step-${index}`]),
	);
	const approvals =
		workflow.approvals ?? (workflow.approval ? [workflow.approval] : []);
	const gates = new Map<string, NonNullable<Workflow<S>["approval"]>>();
	for (const approval of approvals)
		if (!names.has(approval.before))
			throw new Error("人工确认节点引用了不存在的步骤");
	const terminals = new Set(names.values());
	for (const current of workflow.steps) {
		const name = names.get(current.id);
		if (!name) throw new Error("任务图缺少节点");
		const deps = (plan.dependencies.get(current.id) ?? []).map((id) => {
			const n = names.get(id);
			if (!n) throw new Error("任务图依赖不存在");
			terminals.delete(n);
			return n;
		});
		let entrance = name;
		const approval = approvals.find((item) => item.before === current.id);
		if (approval) {
			entrance = `gate-${name}`;
			gates.set(entrance, approval);
			builder.addNode(entrance, async (snapshot) => {
				if (
					(plan.dependencies.get(current.id) ?? []).some(
						(dep) => !snapshot.outputs[dep]?.trace,
					)
				)
					return {};
				if (snapshot.outputs[`approval-${current.id}`]) return {};
				const before = plan.materialize(snapshot.initial, snapshot.outputs);
				if ((current.skipReason ?? current.when?.(before)) !== undefined)
					return {};
				const form = approval.form(before);
				if (!form) return {};
				const answer: unknown = interrupt(form);
				const value = structuredClone(before);
				await workflow.restore?.(value);
				await approval.accept(
					execution.context(current, value),
					z.record(z.string(), z.string()).parse(answer),
				);
				return {
					outputs: {
						[`approval-${current.id}`]: {
							changes: stateChanges(before, value),
						},
					},
				};
			});
			builder.addEdge(entrance, name);
		}
		builder.addNode(name, async (snapshot, nodeConfig) => {
			if (
				(plan.dependencies.get(current.id) ?? []).some(
					(dep) => !snapshot.outputs[dep]?.trace,
				)
			)
				return {};
			if (snapshot.outputs[current.id]?.trace) return {};
			return limit(async () => {
				const before = plan.materialize(snapshot.initial, snapshot.outputs);
				await workflow.restore?.(before);
				const nodeSignal = nodeConfig.signal
					? AbortSignal.any([execution.signal, nodeConfig.signal])
					: execution.signal;
				const localExecution = {
					...execution,
					signal: nodeSignal,
					context: (step: Pick<Step<S>, "id">, state: S) => ({
						...execution.context(step, state),
						signal: nodeSignal,
					}),
				};
				const { value, trace } = await executeBudgeted(
					current,
					before,
					localExecution,
					options.graph?.attempts?.[current.id] ?? 0,
					options.graph?.nodeLimitsDisabled ?? false,
				);
				return {
					outputs: {
						[current.id]: { changes: stateChanges(before, value), trace },
					},
				};
			});
		});
		if (deps.length) builder.addEdge(deps, entrance);
		else builder.addEdge(START, entrance);
	}
	for (const name of terminals) builder.addEdge(name, END);
	if (!workflow.steps.length) builder.addEdge(START, END);
	const graph = builder.compile({
		checkpointer: options.graph?.checkpointer ?? new MemorySaver(),
	});
	const config = {
		configurable: { thread_id: options.graph?.threadId ?? randomUUID() },
		signal: execution.signal,
		recursionLimit: Math.max(100, workflow.steps.length * 5),
		maxConcurrency: workflow.concurrency ?? 3,
		durability: "sync" as const,
	};
	const identity = stableJson([
		workflow.id,
		workflow.revision,
		options.input,
		options.runtime.id,
		execution.rules,
		options.workspace,
		workflow.steps.map((item) => [
			item.id,
			item.dependsOn,
			item.resources,
			item.inputs,
			item.budget,
		]),
		approvals.map((item) => item.before),
	]);
	let snapshot = await graph.getState(config);
	if (options.graph?.resume) {
		if (snapshot.values.identity !== identity)
			throw new Error("恢复请求与检查点的原始需求或工作流不一致");
	} else {
		if (snapshot.values.identity !== undefined)
			throw new Error("任务检查点已存在，请显式恢复或使用新的任务标识");
		execution.bus.emit({
			type: "run:plan",
			nodes: workflow.steps.map((item) => ({
				id: item.id,
				title: item.title,
				dependsOn: [...(plan.dependencies.get(item.id) ?? [])],
			})),
			concurrency: workflow.concurrency ?? 3,
		});
		await graph.invoke(
			{ initial: workflow.init(options.input), outputs: {}, identity },
			config,
		);
		snapshot = await graph.getState(config);
	}
	const amendment = options.graph?.amendment;
	if (amendment && snapshot.values.amendment !== amendment.id) {
		const affected = new Set(amendment.nodes);
		for (const id of affected)
			if (!names.has(id)) throw new Error(`不能重排不存在的步骤：${id}`);
		for (const id of plan.ordered)
			if ((plan.dependencies.get(id) ?? []).some((dep) => affected.has(dep)))
				affected.add(id);
		const initial = plan.materialize(
			snapshot.values.initial,
			snapshot.values.outputs,
		);
		await workflow.restore?.(initial);
		await workflow.amend?.(
			execution.context({ id: "human-amendment" }, initial),
			amendment.answers,
		);
		const retained: Record<string, NodeOutput> = { __reset__: { changes: [] } };
		for (const [id, output] of Object.entries<NodeOutput>(
			snapshot.values.outputs,
		)) {
			if (
				affected.has(id) ||
				(id.startsWith("approval-") && affected.has(id.slice(9)))
			)
				continue;
			retained[id] = { ...output, changes: [] };
		}
		await graph.updateState(
			config,
			{ initial, outputs: retained, amendment: amendment.id },
			START,
		);
		snapshot = await graph.getState(config);
		execution.bus.emit({
			type: "run:rescheduled",
			nodes: [...affected],
			reason: amendment.answers.notes ?? "用户要求继续修复",
		});
	}

	while (snapshot.next.length) {
		execution.signal.throwIfAborted();
		if (snapshot.tasks.some((task) => task.interrupts?.length)) {
			const value = plan.materialize(
				snapshot.values.initial,
				snapshot.values.outputs,
			);
			const pausedTask = snapshot.tasks.find((task) => task.interrupts?.length);
			const form = pausedTask
				? gates.get(pausedTask.name)?.form(value)
				: undefined;
			if (!form) throw new Error("检查点的人工确认节点与工作流不一致");
			const answer = await options.answerer?.(form);
			execution.signal.throwIfAborted();
			if (!answer)
				throw new WorkflowPaused(
					form,
					pausedTask && gates.get(pausedTask.name)?.before === "deliver"
						? workflow.preview?.(value)
						: undefined,
				);
			await graph.invoke(new Command({ resume: answer }), config);
		} else await graph.invoke(null, config);
		snapshot = await graph.getState(config);
	}
	if (plan.ordered.some((id) => !snapshot.values.outputs[id]?.trace))
		throw new Error("任务图结束时仍有未完成的依赖节点");
	return {
		state: plan.materialize(snapshot.values.initial, snapshot.values.outputs),
		rules: execution.rules,
		trace: plan.ordered.flatMap((id) => {
			const trace = snapshot.values.outputs[id]?.trace;
			return trace ? [trace] : [];
		}),
		ms: Math.round(performance.now() - execution.startedAt),
	};
}
async function executeBudgeted<S>(
	current: Step<S>,
	initial: S,
	execution: ReturnType<typeof createExecution<S>>,
	priorAttempts: number,
	disableLimits: boolean,
) {
	const budget = disableLimits ? undefined : current.budget;
	const retries = current.budget?.retries ?? 0;
	for (let retry = 0; ; retry++) {
		const value = structuredClone(initial);
		const attempt = priorAttempts + retry + 1;
		const control = new AbortController();
		const signal = AbortSignal.any([execution.signal, control.signal]);
		const timeoutMs = budget?.timeoutMs;
		let remainingMs = timeoutMs;
		let activeSince = performance.now();
		let timer: ReturnType<typeof setTimeout> | undefined;
		let waiting = 0;
		const armTimer = () => {
			activeSince = performance.now();
			if (remainingMs !== undefined && !signal.aborted)
				timer = setTimeout(
					() =>
						control.abort(
							new NodeBudgetExceeded(current.id, "执行时间达到本节点预算"),
						),
					Math.max(0, remainingMs),
				);
		};
		const waitForHuman = async <T>(wait: () => Promise<T>): Promise<T> => {
			signal.throwIfAborted();
			if (waiting++ === 0) {
				clearTimeout(timer);
				if (remainingMs !== undefined)
					remainingMs -= performance.now() - activeSince;
			}
			try {
				return await wait();
			} finally {
				if (--waiting === 0) armTimer();
			}
		};
		armTimer();
		let tools = 0;
		let chars = 0;
		const runtime = execution.context(current, value).runtime;
		const guarded = {
			...execution,
			signal,
			context: (step: Pick<Step<S>, "id">, state: S) => ({
				...execution.context(step, state),
				waitForHuman,
				signal,
				runtime: {
					id: runtime.id,
					async *run(request: Parameters<typeof runtime.run>[0]) {
						for await (const event of runtime.run({ ...request, signal })) {
							if (event.type === "tool" && event.phase !== "started") tools++;
							if (event.type === "delta") chars += event.text.length;
							if (
								(budget?.maxTools !== undefined && tools > budget.maxTools) ||
								(budget?.maxOutputChars !== undefined &&
									chars > budget.maxOutputChars)
							) {
								const error = new NodeBudgetExceeded(
									current.id,
									"工具调用或输出达到本节点预算",
								);
								control.abort(error);
								throw error;
							}
							signal.throwIfAborted();
							yield event;
						}
					},
				},
			}),
		};
		try {
			return {
				value,
				trace: {
					...(await executeStep(current, value, guarded, attempt)),
					attempt,
				},
			};
		} catch (error) {
			if (control.signal.aborted) throw control.signal.reason;
			if (
				execution.signal.aborted ||
				retry >= retries ||
				!(error instanceof ExternalServiceError) ||
				!error.retryable
			)
				throw error;
			execution.bus.emit({
				type: "step:retry",
				step: current.id,
				attempt: attempt + 1,
				reason: error.message,
			});
		} finally {
			if (timer !== undefined) clearTimeout(timer);
		}
	}
}
