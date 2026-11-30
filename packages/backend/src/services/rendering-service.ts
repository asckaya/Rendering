import { createHash, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createPiRuntime } from "../core/agents/pi-adapter.ts";
import type { ExpertConfig } from "../core/config/expert-config.ts";
import { PRODUCT_DIRS } from "../core/config/product-dirs.ts";
import type { RenderingConfig } from "../core/config/spec.ts";
import { THEMES, type ThemeDefinition } from "../core/design/design-tokens.ts";
import { loadDeviceProfiles } from "../core/design/devices.ts";
import { resolveDesignProvider } from "../core/design/integrations/index.ts";
import { readAuth } from "../core/infra/auth-storage.ts";
import { type Artifact, assertArtifactName } from "../core/run/artifacts.ts";
import {
	describeError,
	ExternalServiceError,
	isCancelled,
	isTimeout,
	RunCancelled,
	RunTimedOut,
} from "../core/run/errors.ts";
import {
	createEventBus,
	type EventBus,
	type RenderingEvent,
} from "../core/run/event-bus.ts";
import { GraphCheckpointer } from "../core/run/graph-checkpointer.ts";
import {
	NodeBudgetExceeded,
	WorkflowPaused,
} from "../core/run/graph-workflow.ts";
import { openProject, slugify } from "../core/run/project.ts";
import { withProjectLock } from "../core/run/project-lock.ts";
import { buildReport } from "../core/run/report.ts";
import type { RunRecord, RunStore } from "../core/run/run-store.ts";
import { type RunResult, runWorkflow } from "../core/run/workflow.ts";
import { loadWorkflowSpec } from "../core/run/workflow-spec.ts";
import { loadContractRelease } from "../core/skills/contract-release.ts";
import { snapshotEnterpriseSkills } from "../core/skills/skill-package.ts";
import { loadSkillRoots, type Skill } from "../core/skills/skill-registry.ts";
import { channel } from "../utils/channel.ts";
import { type EventLog, eventLogFromEnv } from "../utils/event-log.ts";
import { createLogger } from "../utils/log.ts";
import { redact } from "../utils/redact.ts";
import { codeRevisionWorkflow } from "../workflows/code-revision.ts";
import { type PageState, pageWorkflow } from "../workflows/page/index.ts";
import { createArtifactService } from "./artifact-service.ts";
import {
	completeConversation,
	conversationView,
	prepareConversation,
	saveMemory,
} from "./conversation-memory.ts";
import { prepareElementFeedback } from "./element-feedback.ts";
import { deliverRun, resetWorkspace } from "./run-delivery.ts";
import {
	freezeExecution,
	type RunJournal,
	readJournal,
	restoredSpec,
	saveJournal,
} from "./run-journal.ts";
import { stageRunPreview } from "./run-preview.ts";
import {
	type TaskOptions,
	taskConfiguration,
	taskInput,
	taskOptionsSchema,
} from "./task-options.ts";

export interface RunOutcome {
	readonly id: string;
	readonly result: RunResult<PageState>;
	readonly files: readonly string[];
	/** Working directory for this run: experts write files and run commands here. */
	readonly workspace: string;
}

export interface RunHandle {
	readonly id: string;
	/** Flat event stream consumed by CLI rendering, HTTP SSE and Electron IPC alike. */
	readonly events: AsyncIterable<RenderingEvent>;
	readonly result: Promise<RunOutcome>;
}

export interface ActiveRun {
	readonly id: string;
	readonly project: string;
	readonly status: "queued" | "running" | "paused";
	readonly cancelRequested: boolean;
}

function formIdFor(
	runId: string,
	form: import("../core/run/questions.ts").QuestionForm,
): string {
	const fingerprint = createHash("sha256")
		.update(
			JSON.stringify([
				form.id,
				form.title,
				form.questions.map((q) => [
					q.id,
					q.label,
					q.type,
					q.options,
					q.required,
					q.placeholder,
					q.default,
				]),
			]),
		)
		.digest("hex")
		.slice(0, 12);
	return `${form.id}-${runId.slice(0, 8)}-${fingerprint}`;
}

function amendmentFor(
	formId: string,
	answers: Readonly<Record<string, string>>,
) {
	const action = answers.decision?.trim();
	if (action !== "修改方案" && action !== "继续修复") return undefined;
	const scope: Record<string, string> = {
		业务: "business",
		品牌: "brand",
		结构: "ux",
		视觉: "ui",
		页面代码: "implement",
	};
	const selected = (answers.scope ?? "")
		.split("\n")
		.flatMap((name) => (scope[name] ? [scope[name]] : []));
	return {
		id: createHash("sha256")
			.update(formId + JSON.stringify(answers))
			.digest("hex"),
		nodes:
			action === "继续修复" ? ["refine"] : selected.length ? selected : ["ux"],
		answers,
	};
}

/** Question wait limit: on timeout the question is skipped so a run never hangs. */
const QUESTION_TIMEOUT_MS = 15 * 60_000;

/** One pending question; the HTTP side resolves it through answer(). */
interface PendingQuestion {
	readonly form?: import("../core/run/questions.ts").QuestionForm;
	readonly formId: string;
	readonly resolve: (answers: Record<string, string> | undefined) => void;
}

export interface Rendering {
	configuration(): RenderingConfig;
	configure(next: RenderingConfig): Promise<void>;
	readonly experts: readonly ExpertConfig[];
	readonly skills: readonly Skill[];
	readonly themes: readonly ThemeDefinition[];
	/** Directory holding the orchestration files the UI lists and edits. */
	readonly workflowDirs: string;
	readonly artifacts: ReturnType<typeof createArtifactService>;
	run(
		input: string,
		options?: {
			readonly signal?: AbortSignal;
			readonly project?: string;
			readonly task?: TaskOptions;
		},
	): RunHandle;
	/** Save a human-authored correction as a new checked delivery, preserving its parent. */
	revise(
		parentRunId: string,
		input: { text: string; files: readonly Artifact[] },
	): RunHandle;
	/** Tasks actually held by this service; a historical "running" does not imply a live handle. */
	activeRuns(): readonly ActiveRun[];
	resume(runId: string): Promise<RunHandle>;
	/** Remove node caps and the total deadline from a paused task without starting a model call. */
	removeExecutionLimits(runId: string): Promise<void>;
	/** Only cancel runs this service holds; the terminal state still comes from the run itself. */
	cancel(runId: string): boolean;
	history(limit?: number): readonly RunRecord[];
	load(id: string): Promise<
		| {
				record: RunRecord;
				events: RenderingEvent[];
				conversation?: {
					parentRunId?: string;
					task?: TaskOptions;
					turns: { id: string; input: string; answers: readonly string[] }[];
				};
		  }
		| undefined
	>;
	readArtifact(name: string, project?: string): Promise<string>;
	/**
	 * Project artifact listing.
	 *
	 * Carries the producing runId and time so the UI can tell this round's files from leftovers.
	 */
	listArtifacts(project: string): Promise<
		readonly {
			readonly name: string;
			readonly bytes: number;
			readonly mtime: number;
			readonly runId: string | undefined;
		}[]
	>;
	/** Whether a run is currently waiting for user answers. */
	pendingQuestion(runId: string): { readonly formId: string } | undefined;
	validateAnswer(
		runId: string,
		answers: Record<string, string>,
		formId?: string,
	):
		| {
				code: "NO_PENDING_QUESTION" | "STALE_QUESTION" | "INVALID_ANSWER";
				message: string;
		  }
		| undefined;
	/** Resolve a pending question; returns false when nothing is pending. */
	answer(
		runId: string,
		answers: Readonly<Record<string, string>>,
		formId?: string,
	): boolean;
	close(): Promise<void>;
}

/**
 * Application service that turns one run into an observable, persistable object.
 *
 * Callers never need workflow, event bus or database details:
 * they subscribe to events, await the result and read history.
 */
export async function createRendering(input: {
	config: RenderingConfig;
	store: RunStore;
	eventLog?: EventLog;
}): Promise<Rendering> {
	const { config, store } = input;
	const eventLog = input.eventLog ?? eventLogFromEnv();
	const logger = createLogger("run");
	const artifacts = createArtifactService(config, store);
	const skills = await snapshotEnterpriseSkills(
		config.rootDir,
		await loadSkillRoots(config.skillRoots),
	);
	const current = { config, skills };

	// Pending questions live here: the workflow waits, the HTTP side answers.
	const pendingQuestions = new Map<string, PendingQuestion>();
	// Per-project queue, used to report "queued, position 2".
	const queues = new Map<string, string[]>();
	const active = new Map<
		string,
		{
			id: string;
			project: string;
			status: "queued" | "running" | "paused";
			controller: AbortController;
		}
	>();
	const running = new Set<Promise<RunOutcome>>();
	const preparing = new Set<Promise<unknown>>();
	let closing: Promise<void> | undefined;
	const recovered = new Map<string, RunJournal>();
	const updatingLimits = new Set<string>();
	class ServiceSuspended extends Error {}

	for (const record of store.list(10000)) {
		if (!["running", "queued", "paused"].includes(record.status)) continue;
		const journal = await readJournal(config.rootDir, record.id);
		if (!journal) continue;
		const savedForm = journal.form;
		const recoveryVersion = store.events(record.id, 100000).length;
		const accepted = savedForm
			? store
					.events(record.id, 100000)
					.findLast(
						(event) =>
							event.type === "question:answered" &&
							event.formId === formIdFor(record.id, savedForm),
					)
			: undefined;
		const wasAnswered = accepted !== undefined;
		const form =
			journal.form && !wasAnswered
				? journal.form
				: {
						id: `recover-${record.id}-${recoveryVersion}`,
						title:
							"任务执行曾中断，已保存完成节点。输入“继续”恢复，或输入“停止”。",
						questions: [
							{
								id: "decision",
								label: "继续 / 停止",
								type: "text" as const,
								options: [],
								required: true,
							},
						],
					};
		const amendment =
			accepted?.type === "question:answered"
				? amendmentFor(accepted.formId, accepted.answers)
				: undefined;
		const next = {
			...journal,
			form,
			resume: true,
			...(amendment ? { amendment } : {}),
		};
		await saveJournal(config.rootDir, next);
		recovered.set(record.id, next);
		store.pause(record.id);
		if (!journal.form || wasAnswered)
			store.appendEvent(record.id, {
				type: "question:asked",
				formId: formIdFor(record.id, form),
				title: form.title,
				questions: form.questions,
			});
		store.appendEvent(record.id, {
			type: "run:paused",
			reason: "服务已重启，等待明确恢复",
		});
	}

	/**
	 * Clarification loop: prefer events (HTTP/Electron clients answer),
	 * and fall back to the transport's own mechanism (CLI readline) when no client takes over.
	 * On timeout the question is skipped so a run never hangs.
	 */
	const buildAnswerer = (
		runId: string,
		bus: EventBus,
		signal: AbortSignal,
		fallback:
			| ((
					form: import("../core/run/questions.ts").QuestionForm,
			  ) => Promise<import("../core/run/questions.ts").Answers | undefined>)
			| undefined,
		durable = false,
	) => {
		return async (form: import("../core/run/questions.ts").QuestionForm) => {
			const formId = formIdFor(runId, form);
			const accepted = store
				.events(runId, 100000)
				.findLast(
					(event) =>
						event.type === "question:answered" && event.formId === formId,
				);
			if (accepted?.type === "question:answered") return accepted.answers;
			bus.emit({
				type: "question:asked",
				formId,
				title: form.title,
				questions: form.questions,
			});

			const answers = await new Promise<Record<string, string> | undefined>(
				(resolve, reject) => {
					let settled = false;
					const complete = (value: Record<string, string> | undefined) => {
						if (settled) return;
						settled = true;
						clearTimeout(timer);
						signal.removeEventListener("abort", aborted);
						pendingQuestions.delete(runId);
						if (value !== undefined)
							bus.emit({ type: "question:answered", formId, answers: value });
						resolve(value);
					};
					const aborted = () => {
						complete(undefined);
					};
					const timer = durable
						? undefined
						: setTimeout(() => {
								bus.emit({
									type: "question:skipped",
									formId,
									reason: "等待回答超时",
								});
								complete(undefined);
							}, QUESTION_TIMEOUT_MS);

					pendingQuestions.set(runId, {
						form,
						formId,
						resolve: complete,
					});
					signal.addEventListener("abort", aborted, { once: true });
					if (signal.aborted) aborted();

					// With a local answerer such as the CLI, wait on both and take the first answer.
					if (fallback !== undefined) {
						void fallback(form).then(
							(local) => {
								if (local === undefined) return;
								const pending = pendingQuestions.get(runId);
								if (pending === undefined || pending.formId !== formId) return;
								pendingQuestions.delete(runId);
								pending.resolve(local);
							},
							(error: unknown) => {
								const pending = pendingQuestions.get(runId);
								if (pending === undefined || pending.formId !== formId) return;
								clearTimeout(timer);
								signal.removeEventListener("abort", aborted);
								pendingQuestions.delete(runId);
								reject(error);
							},
						);
					}
				},
			);

			if (answers === undefined) return undefined;

			return answers;
		};
	};

	function start(
		text: string,
		options?: {
			readonly signal?: AbortSignal;
			readonly project?: string;
			readonly task?: TaskOptions;
		},
		restored?: RunJournal,
		revision?: { parentRunId: string; files: readonly Artifact[] },
	): RunHandle {
		if (closing) throw new Error("应用服务正在关闭，无法开始新的设计");
		const skills = restored?.skills ?? current.skills;
		let task = taskOptionsSchema.parse(restored?.task ?? options?.task ?? {});
		if (
			!restored &&
			task.conversation !== "new" &&
			[...active.values()].some(
				(run) =>
					run.project === slugify(options?.project ?? "default") &&
					run.status === "paused",
			)
		)
			throw new Error("该会话正在等待人工确认，请先回答确认卡片，或开始新会话");
		if (
			!restored &&
			task.conversation !== "new" &&
			[...recovered.values()].some(
				(run) => run.project === slugify(options?.project ?? "default"),
			)
		)
			throw new Error("该会话有待恢复的任务，请先回答恢复卡片，或开始新会话");
		const baseConfig: RenderingConfig = restored
			? {
					...current.config,
					...restored.config,
					runtime:
						restored.runtimeId === "pi"
							? createPiRuntime({
									cwd: restored.config.rootDir,
									agentDir: restored.config.agentDir,
									models: restored.config.models,
									modelsPath: join(restored.assetRoot, "models/models.json"),
									...(restored.config.thinkingLevel
										? { thinkingLevel: restored.config.thinkingLevel }
										: {}),
								})
							: current.config.runtime,
				}
			: current.config;
		let config = restored
			? baseConfig
			: taskConfiguration(baseConfig, task, skills);
		const id = restored?.id ?? randomUUID();
		if (active.has(id)) throw new Error("任务已在执行，不能重复恢复");
		const projectSlug =
			restored?.project ?? slugify(options?.project ?? "default");
		const bus = createEventBus();
		const stream = channel<RenderingEvent>();
		const startedAt = Date.now();
		const controller = new AbortController();
		const control = {
			id,
			project: projectSlug,
			status: "queued" as "queued" | "running" | "paused",
			controller,
		};
		const externalAbort = () => controller.abort(options?.signal?.reason);
		options?.signal?.addEventListener("abort", externalAbort, { once: true });
		if (options?.signal?.aborted) externalAbort();

		const ahead = queues.get(projectSlug) ?? [];
		if (!restored)
			store.create({
				id,
				project: projectSlug,
				workflow: revision ? "code-revision" : config.workflow,
				input: text,
				startedAt,
				...(ahead.length === 0 ? {} : { status: "queued" as const }),
			});
		queues.set(projectSlug, [...ahead, id]);
		logger.debug("run queued", { run: id, project: projectSlug });
		active.set(id, control);
		bus.subscribe((event) => {
			stream.push(event);
			eventLog?.record(id, event);
			// Streaming deltas serve live rendering only and are not persisted: hundreds of KB per run, and replay does not need them.
			if (event.type !== "agent:delta") store.appendEvent(id, event);
		});

		if (ahead.length > 0) {
			bus.emit({
				type: "run:queued",
				position: ahead.length,
				project: projectSlug,
			});
		}

		let workspacePath = restored?.workspace ?? "";
		let journal = restored;

		const work = (async (): Promise<RunOutcome> => {
			// Serialise per project: ledger and dist are single-writer, so concurrency overwrites.
			const opening = openProject(config.workspaceRoot, projectSlug);
			preparing.add(opening);
			void opening.then(
				() => preparing.delete(opening),
				() => preparing.delete(opening),
			);
			const project = await opening;
			workspacePath = restored?.workspace ?? join(project.dir, ".runs", id);
			await mkdir(workspacePath, { recursive: true });
			if (!restored)
				await resetWorkspace(workspacePath, join(workspacePath, "artifacts"));
			controller.signal.throwIfAborted();

			while (true) {
				const outcome = await withProjectLock(project.dir, async () => {
					controller.signal.throwIfAborted();
					control.status = "running";
					store.markRunning(id);
					return executeRun(project);
				});
				if (!("paused" in outcome)) return outcome;
				control.status = "paused";
				store.pause(id);
				queues.set(
					projectSlug,
					(queues.get(projectSlug) ?? []).filter((item) => item !== id),
				);
				bus.emit({ type: "run:paused", reason: outcome.paused.title });
				const answers = await buildAnswerer(
					id,
					bus,
					controller.signal,
					config.answerer,
					true,
				)(outcome.paused);
				if (closing) throw new ServiceSuspended();
				const latestJournal = await readJournal(config.rootDir, id);
				if (journal && latestJournal)
					journal = {
						...journal,
						...(latestJournal.nodeLimitsDisabled
							? { nodeLimitsDisabled: true }
							: {}),
						...(latestJournal.runTimeoutDisabled
							? { runTimeoutDisabled: true }
							: {}),
					};
				controller.signal.throwIfAborted();
				if (!answers || answers.decision?.trim() === "停止")
					throw new RunCancelled();
				const amendment = amendmentFor(formIdFor(id, outcome.paused), answers);
				if (journal && amendment) journal = { ...journal, amendment };
				if (journal) {
					journal = { ...journal, resume: true };
					delete journal.form;
					await saveJournal(config.rootDir, journal);
				}
				control.status = "queued";
				queues.set(projectSlug, [...(queues.get(projectSlug) ?? []), id]);
				bus.emit({ type: "run:resumed" });
			}
		})();
		// Cancel is immediate while waiting for the lock; a running task settles only after the workflow acknowledges it.
		const result = new Promise<RunOutcome>((resolve, reject) => {
			const cancelQueued = () => {
				if (control.status === "queued") reject(new RunCancelled());
			};
			const finish = () =>
				controller.signal.removeEventListener("abort", cancelQueued);
			controller.signal.addEventListener("abort", cancelQueued);
			if (controller.signal.aborted) cancelQueued();
			void work.then(
				(outcome) => {
					finish();
					resolve(outcome);
				},
				(error: unknown) => {
					finish();
					reject(error);
				},
			);
		})
			.catch((error: unknown) => {
				// Directory creation and lock waits can fail too; never leave an unowned running/queued entry.
				const status = store.get(id)?.status;
				if (error instanceof ServiceSuspended) throw error;
				if (
					status === "queued" ||
					status === "running" ||
					status === "paused"
				) {
					const message = redact(describeError(error));
					const cancelled = controller.signal.aborted || isCancelled(error);
					if (cancelled)
						store.cancel(id, { endedAt: Date.now(), error: message });
					else store.fail(id, { endedAt: Date.now(), error: message });
					bus.emit(
						cancelled
							? { type: "run:cancelled", reason: message }
							: { type: "run:fail", error: message },
					);
				}
				throw error;
			})
			.finally(() => {
				options?.signal?.removeEventListener("abort", externalAbort);
				const remaining = (queues.get(projectSlug) ?? []).filter(
					(runId) => runId !== id,
				);
				if (remaining.length) queues.set(projectSlug, remaining);
				else queues.delete(projectSlug);
				pendingQuestions.get(id)?.resolve(undefined);
				active.delete(id);
				stream.close();
			});
		running.add(result);
		void result.then(
			() => running.delete(result),
			() => running.delete(result),
		);

		async function executeRun(
			project: Awaited<ReturnType<typeof openProject>>,
		) {
			const conversation = journal
				? { memory: journal.memory, task: journal.task, input: journal.input }
				: await prepareConversation({
						root: config.rootDir,
						workspace: workspacePath,
						projectDir: project.dir,
						id,
						project: projectSlug,
						text,
						task,
						store,
						artifacts,
					});
			task = conversation.task;
			config = journal
				? { ...config, ...journal.config, runtime: config.runtime }
				: taskConfiguration(baseConfig, task, skills);
			task = {
				...task,
				target: config.target,
				designSystem: config.designSystem,
				theme: config.theme,
				themeMode: config.themeMode,
				fontScale: config.fontScale,
				workflow: config.workflow,
				template: config.template ?? null,
				uiKit: config.uiKit ?? null,
				designSource: config.designSource ?? null,
				designProvider: config.designProvider
					? {
							id: config.designProvider.id,
							ref: config.designProvider.ref,
							...(config.designProvider.baseUrl
								? { baseUrl: config.designProvider.baseUrl }
								: {}),
						}
					: null,
			};
			conversation.memory.task = task;
			await saveMemory(config.rootDir, conversation.memory);
			if (!journal)
				bus.emit({
					type: "run:memory",
					task,
					...(conversation.memory.parentRunId
						? { parentRunId: conversation.memory.parentRunId }
						: {}),
					turns: conversation.memory.turns.map((turn) => ({
						id: turn.runId,
						input: turn.input,
						answers: turn.answers,
					})),
				});
			const phaseStarted = performance.now();
			const signal =
				config.timeoutMs > 0 && !journal?.runTimeoutDisabled
					? AbortSignal.any([
							controller.signal,
							AbortSignal.timeout(
								Math.max(1, config.timeoutMs - (journal?.activeMs ?? 0)),
							),
						])
					: controller.signal;

			try {
				signal.throwIfAborted();
				const feedbackContext =
					!journal && task.feedback?.length
						? await prepareElementFeedback({
								feedback: task.feedback,
								project: projectSlug,
								workspace: workspacePath,
								runId: id,
								config,
								store,
							})
						: "";
				signal.throwIfAborted();
				if (task.feedback?.length)
					bus.emit({ type: "run:feedback", feedback: task.feedback });
				const spec = journal
					? restoredSpec(journal)
					: await loadWorkflowSpec(config.workflowDir, config.workflow);
				if (!revision && !journal && spec.engine === "langgraph")
					journal = await freezeExecution({
						config,
						id,
						project: projectSlug,
						text,
						effectiveInput: [
							taskInput(conversation.input, task),
							feedbackContext,
						]
							.filter(Boolean)
							.join("\n\n"),
						task,
						spec,
						skills,
						workspace: workspacePath,
						memory: conversation.memory,
					});
				const resourceRoot = journal?.assetRoot ?? config.rootDir;
				if (journal && config.runtime.id === "pi")
					config = {
						...config,
						runtime: createPiRuntime({
							agentDir: config.agentDir,
							models: config.models,
							modelsPath: join(journal.assetRoot, "models/models.json"),
							...(config.thinkingLevel
								? { thinkingLevel: config.thinkingLevel }
								: {}),
						}),
					};
				const devices = await loadDeviceProfiles(
					join(resourceRoot, PRODUCT_DIRS.devices),
				);
				const contracts = journal
					? journal.contracts
					: await loadContractRelease(config.rootDir);

				const workflow = revision
					? codeRevisionWorkflow({
							...revision,
							...(config.browserExecutable
								? { browserExecutable: config.browserExecutable }
								: {}),
							parentTokens: await artifacts.readRun(
								revision.parentRunId,
								"tokens.json",
							),
						})
					: pageWorkflow({
							...(contracts ? { contracts } : {}),
							...(config.browserExecutable
								? { browserExecutable: config.browserExecutable }
								: {}),
							...(spec === undefined ? {} : { spec }),
							experts: config.experts,
							skills: [...(journal?.skills ?? skills)],
							target: config.target,
							...(config.designSource === undefined
								? {}
								: { designSource: config.designSource }),
							outputDir: project.artifactsDir,
							...(conversation.memory.sourceRunId
								? {
										continuationSource: conversation.memory.sourceRunId,
										continuationReference: join(
											workspacePath,
											".conversation",
											id,
										),
									}
								: {}),
							theme: config.theme,
							answerer: buildAnswerer(id, bus, signal, config.answerer),
							designSystem: config.designSystem,
							themeMode: config.themeMode,
							...(task.feedback === undefined
								? {}
								: {
										feedback: task.feedback.map((item) => ({
											file: item.file,
											...(item.uiId === undefined ? {} : { uiId: item.uiId }),
											...(item.region === undefined
												? {}
												: { region: item.region }),
											...(item.tag === undefined ? {} : { tag: item.tag }),
											...(item.path === undefined ? {} : { path: item.path }),
											...(item.text === undefined ? {} : { text: item.text }),
											comment: item.comment,
										})),
									}),
							...(config.template === undefined
								? {}
								: { template: config.template }),
							designSystemRoot: join(resourceRoot, PRODUCT_DIRS.designSystems),
							templateRoot: join(resourceRoot, PRODUCT_DIRS.templates),
							standardsRoot: join(resourceRoot, PRODUCT_DIRS.standards),
							policiesRoot: join(resourceRoot, PRODUCT_DIRS.policies),
							devices,
							fontScale: config.fontScale,
							maxRepairRounds: config.maxRepairRounds,
							...(config.designProvider === undefined
								? {}
								: {
										designProvider: withDesignToken(
											config.designProvider,
											config.agentDir,
										),
									}),
							...(config.uiKit === undefined ? {} : { uiKit: config.uiKit }),
						});

				const checkpointer =
					workflow.engine === "langgraph"
						? new GraphCheckpointer(
								join(config.rootDir, ".rendering", "runs", id, "graph.sqlite"),
							)
						: undefined;
				const outcome = await runWorkflow(workflow, {
					...(checkpointer === undefined
						? {}
						: {
								graph: {
									threadId: id,
									nodeLimitsDisabled: journal?.nodeLimitsDisabled ?? false,
									checkpointer,
									resume: journal?.resume ?? false,
									...(journal?.amendment
										? { amendment: journal.amendment }
										: {}),
									attempts: Object.fromEntries(
										store
											.events(id, 100000)
											.filter((event) => event.type === "step:start")
											.map((event) => [event.step, event.attempt ?? 1]),
									),
								},
								answerer: async (form) => {
									const key = formIdFor(id, form);
									const accepted = store
										.events(id, 100000)
										.findLast(
											(event) =>
												event.type === "question:answered" &&
												event.formId === key,
										);
									return accepted?.type === "question:answered" &&
										["确认", "确认交付"].includes(
											accepted.answers.decision?.trim() ?? "",
										)
										? accepted.answers
										: undefined;
								},
							}),
					input:
						journal?.input ??
						[taskInput(conversation.input, task), feedbackContext]
							.filter(Boolean)
							.join("\n\n"),
					runtime: config.runtime,
					rules: config.rules,
					bus,
					signal,
					timeoutMs: config.timeoutMs,
					workspace: workspacePath,
				}).finally(() => checkpointer?.close());
				signal.throwIfAborted();

				return await deliverRun({
					id,
					result: {
						...outcome,
						ms:
							(journal?.activeMs ?? 0) +
							Math.round(performance.now() - phaseStarted),
					},
					workspace: workspacePath,
					artifactsDir: project.artifactsDir,
					snapshotDir: join(config.rootDir, ".rendering", "runs", id),
					projectDir: project.dir,
					summary: buildReport(outcome.state.findings).summary,
					beforeFinish: () =>
						completeConversation(
							config.rootDir,
							project.dir,
							conversation.memory,
							outcome.state,
						),
					keepWorkspace: config.keepWorkspace,
					store,
					bus,
				}).then((outcome) => {
					logger.info("run delivered", {
						run: id,
						project: projectSlug,
					});
					return outcome;
				});
			} catch (error) {
				if (
					journal &&
					(error instanceof WorkflowPaused ||
						error instanceof NodeBudgetExceeded ||
						(error instanceof ExternalServiceError && error.retryable))
				) {
					if (error instanceof WorkflowPaused && error.preview)
						await stageRunPreview({
							root: config.rootDir,
							id,
							workspace: workspacePath,
							...error.preview,
						});
					const form =
						error instanceof WorkflowPaused
							? error.form
							: {
									id: `retry-${store.events(id, 100000).length}`,
									title: redact(describeError(error)),
									questions: [
										{
											id: "decision",
											label:
												"输入“重试”授权重新执行未完成节点，或输入“停止”。已完成节点不会重跑。",
											type: "text" as const,
											options: [],
											required: true,
										},
									],
								};
					journal = {
						...journal,
						form,
						resume: true,
						activeMs:
							journal.activeMs + Math.round(performance.now() - phaseStarted),
					};
					await saveJournal(config.rootDir, journal);
					return { paused: form };
				}
				// Redact on the way out: a provider echoing a token must not reach disk, DB or SSE.
				const message = redact(describeError(error));

				logger.warn("run interrupted", { run: id, error: message });

				if (isTimeout(error) || isTimeout(signal.reason)) {
					const timedOut = new RunTimedOut(undefined, config.timeoutMs, {
						cause: error,
					});
					store.fail(id, { endedAt: Date.now(), error: timedOut.message });
					bus.emit({ type: "run:fail", error: timedOut.message });
					throw timedOut;
				}

				if (closing && journal) {
					journal = { ...journal, resume: true };
					await saveJournal(config.rootDir, journal);
					store.pause(id);
					throw new ServiceSuspended();
				}

				// User cancellation is not failure: keep no partial artifacts and record cancelled.
				if (controller.signal.aborted || isCancelled(error)) {
					store.cancel(id, { endedAt: Date.now(), error: message });
					bus.emit({ type: "run:cancelled", reason: message });
					throw new RunCancelled(undefined, { cause: error });
				}

				store.fail(id, { endedAt: Date.now(), error: message });
				bus.emit({ type: "run:fail", error: message });
				throw error;
			}
		}

		return { id, events: stream, result };
	}

	function validateAnswer(
		runId: string,
		answers: Record<string, string>,
		formId?: string,
	): ReturnType<Rendering["validateAnswer"]> {
		if (updatingLimits.has(runId))
			return {
				code: "INVALID_ANSWER",
				message: "正在解除执行限制，请稍后提交。",
			};
		const pending = pendingQuestions.get(runId);
		const form = pending?.form ?? recovered.get(runId)?.form;
		const expected =
			pending?.formId ?? (form ? formIdFor(runId, form) : undefined);
		if (!expected)
			return {
				code: "NO_PENDING_QUESTION",
				message:
					"当前没有待回答的问题；该问题可能已提交或任务已进入下一步，请刷新查看。",
			};
		if (formId !== undefined && formId !== expected)
			return {
				code: "STALE_QUESTION",
				message: "确认卡片已更新，请刷新任务后回答最新卡片；本次回答未提交。",
			};
		const missing = form?.questions.filter(
			(item) => item.required && !answers[item.id]?.trim(),
		);
		if (missing?.length)
			return {
				code: "INVALID_ANSWER",
				message: `请填写必填项：${missing.map((item) => item.id).join("、")}`,
			};
		const actions = form?.id.startsWith("design-approval")
			? ["确认", "修改方案", "停止"]
			: form?.id.startsWith("delivery-approval")
				? ["确认交付", "继续修复", "停止"]
				: form?.id.startsWith("recover-")
					? ["继续", "停止"]
					: form?.id.startsWith("retry-")
						? ["重试", "停止"]
						: undefined;
		if (actions && !actions.includes(answers.decision?.trim() ?? ""))
			return {
				code: "INVALID_ANSWER",
				message: `请在操作项中选择或输入：${actions.join(" / ")}；补充意见请填在补充要求栏。`,
			};
		if (answers.decision?.trim() === "修改方案" && !answers.notes?.trim())
			return {
				code: "INVALID_ANSWER",
				message: "选择修改方案时，请填写补充要求或修改意见。",
			};
		return undefined;
	}

	return {
		validateAnswer,
		revise(parentRunId, input) {
			const parent = store.get(parentRunId);
			if (parent?.status !== "done")
				throw new Error("代码修订必须基于已交付的版本");
			if (!input.text.trim()) throw new Error("代码修订需要说明修改内容");
			const names = new Set<string>();
			for (const file of input.files) {
				assertArtifactName(file.name);
				if (names.has(file.name)) throw new Error("修订文件名重复");
				names.add(file.name);
				if (file.name !== "page.html" && !file.name.startsWith("assets/"))
					throw new Error("代码修订只接受页面与 assets 资源");
				if (
					file.name === "page.html" &&
					(file.kind !== "html" || typeof file.contents !== "string")
				)
					throw new Error("页面必须提供 HTML 文本");
			}
			if (!names.has("page.html")) throw new Error("代码修订缺少 page.html");
			return start(
				input.text,
				{ project: parent.project, task: { parentRunId } },
				undefined,
				{
					parentRunId,
					files: input.files.map((file) => ({
						...file,
						contents:
							typeof file.contents === "string"
								? file.contents
								: new Uint8Array(file.contents),
					})),
				},
			);
		},
		async removeExecutionLimits(id) {
			if (updatingLimits.has(id)) throw new Error("该任务正在更新执行限制");
			if (store.get(id)?.status !== "paused")
				throw new Error("只能解除暂停任务的执行限制");
			updatingLimits.add(id);
			try {
				const saved = await readJournal(current.config.rootDir, id);
				if (!saved) throw new Error("任务缺少可恢复的执行快照");
				if (store.get(id)?.status !== "paused")
					throw new Error("任务状态已变化，请稍后重试");
				const next = {
					...saved,
					nodeLimitsDisabled: true,
					runTimeoutDisabled: true,
				};
				await saveJournal(current.config.rootDir, next);
				if (recovered.has(id)) recovered.set(id, next);
				store.appendEvent(id, {
					type: "run:limits",
					nodeLimitsDisabled: true,
					runTimeoutDisabled: true,
					reason:
						"用户解除任务总时限及节点时长、工具次数与输出长度限制；保留原始工作流和已完成检查点。",
				});
			} finally {
				updatingLimits.delete(id);
			}
		},
		artifacts,
		configuration: () => current.config,
		async configure(next) {
			const nextSkills = await snapshotEnterpriseSkills(
				next.rootDir,
				await loadSkillRoots(next.skillRoots),
			);
			current.config = next;
			current.skills = nextSkills;
		},
		get experts() {
			return current.config.experts;
		},
		get workflowDirs() {
			return current.config.workflowDir;
		},
		get skills() {
			return current.skills;
		},
		themes: THEMES,

		activeRuns() {
			return [...active.values()].map(
				({ id, project, status, controller }) => ({
					id,
					project,
					status,
					cancelRequested: controller.signal.aborted,
				}),
			);
		},

		cancel(runId) {
			const control = active.get(runId);
			if (!control) {
				if (!recovered.has(runId)) return false;
				recovered.delete(runId);
				store.cancel(runId, {
					endedAt: Date.now(),
					error: "用户停止已暂停的任务",
				});
				store.appendEvent(runId, {
					type: "run:cancelled",
					reason: "用户停止已暂停的任务",
				});
				return true;
			}
			control.controller.abort(new RunCancelled());
			return true;
		},

		run: start,
		async resume(id) {
			const journal =
				recovered.get(id) ?? (await readJournal(current.config.rootDir, id));
			const record = store.get(id);
			if (
				!journal ||
				!record ||
				record.status === "done" ||
				record.status === "cancelled"
			)
				throw new Error("该任务没有可恢复的检查点");
			recovered.delete(id);
			return start(
				journal.text,
				{ project: journal.project },
				{ ...journal, resume: true },
			);
		},

		history(limit = 20) {
			return store.list(limit);
		},

		async load(id) {
			const record = store.get(id);
			if (!record) return undefined;
			const conversation = await conversationView(current.config.rootDir, id);
			return {
				record,
				events: [...store.events(id, 100000)],
				...(conversation ? { conversation } : {}),
			};
		},

		async listArtifacts(project) {
			const manifest = await artifacts.projectManifest(project);
			return manifest.artifacts.map(({ name, bytes, mtime, runId }) => ({
				name,
				bytes,
				mtime,
				runId,
			}));
		},

		pendingQuestion(runId) {
			const pending = pendingQuestions.get(runId);
			const form = recovered.get(runId)?.form;
			return pending
				? { formId: pending.formId }
				: form
					? { formId: formIdFor(runId, form) }
					: undefined;
		},

		answer(runId, answers, formId) {
			if (validateAnswer(runId, answers, formId)) return false;
			const pending = pendingQuestions.get(runId);
			if (pending === undefined) {
				const journal = recovered.get(runId);
				if (!journal?.form) return false;
				recovered.delete(runId);
				store.appendEvent(runId, {
					type: "question:answered",
					formId: formIdFor(runId, journal.form),
					answers,
				});
				if (answers.decision?.trim() === "停止") {
					store.cancel(runId, { endedAt: Date.now(), error: "用户停止任务" });
					store.appendEvent(runId, {
						type: "run:cancelled",
						reason: "用户停止任务",
					});
					return true;
				}
				const amendment = amendmentFor(formIdFor(runId, journal.form), answers);
				const resumed = start(
					journal.text,
					{ project: journal.project },
					{ ...journal, resume: true, ...(amendment ? { amendment } : {}) },
				);
				void (async () => {
					for await (const event of resumed.events) void event;
				})();
				void resumed.result.catch((error: unknown) =>
					logger.warn("recovered run interrupted", {
						run: runId,
						error: redact(describeError(error)),
					}),
				);
				return true;
			}
			pendingQuestions.delete(runId);
			pending.resolve({ ...answers });
			return true;
		},

		async readArtifact(name, project) {
			if (project === undefined) throw new Error("读取产物必须指定项目");
			return (await artifacts.readProject(project, name)).toString("utf8");
		},

		close() {
			if (closing) return closing;
			for (const control of active.values())
				control.controller.abort(new RunCancelled());
			closing = Promise.allSettled([...running, ...preparing]).then(() =>
				store.close(),
			);
			return closing;
		},
	};
}

/**
 * Resolve a design-source token.
 *
 * Config only carries { id, ref }; the token is read from the environment variable
 * each provider declares (FIGMA_TOKEN / PENPOT_TOKEN / OPENDESIGN_TOKEN), so keys never reach git.
 * An explicit token in config still wins, which keeps local debugging simple.
 */
function withDesignToken(
	provider: {
		id: string;
		ref: string;
		baseUrl?: string | undefined;
		token?: string | undefined;
	},
	agentDir: string,
) {
	if (provider.token !== undefined && provider.token.length > 0)
		return provider;
	const saved = readAuth(agentDir)[`design:${provider.id}`]?.key;
	if (saved) return { ...provider, token: saved };

	const definition = resolveDesignProvider(provider.id);
	const envName = definition?.credentials[0];
	const fromEnv = envName === undefined ? undefined : process.env[envName];

	return fromEnv === undefined || fromEnv.length === 0
		? provider
		: { ...provider, token: fromEnv };
}
