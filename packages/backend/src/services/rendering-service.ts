import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { createPiRuntime } from "../core/agents/pi-adapter.ts";
import type { ExpertConfig } from "../core/config/expert-config.ts";
import type { RenderingConfig } from "../core/config/spec.ts";
import { THEMES, type ThemeDefinition } from "../core/design/design-tokens.ts";
import { limitBrowsers } from "../core/infra/cdp.ts";
import { type Artifact, assertArtifactName } from "../core/run/artifacts.ts";
import {
	describeError,
	isCancelled,
	RunCancelled,
} from "../core/run/errors.ts";
import {
	createEventBus,
	type EventBus,
	type RenderingEvent,
	type StreamedEvent,
} from "../core/run/event-bus.ts";
import {
	listProjectDirs,
	openProject,
	readProjectManifest,
	slugify,
	writeProjectManifest,
} from "../core/run/project.ts";
import type { Answers, QuestionForm } from "../core/run/questions.ts";
import { claimRun, HEARTBEAT_MS, LEASE_MS } from "../core/run/run-lease.ts";
import { createRunScheduler } from "../core/run/run-scheduler.ts";
import type {
	RunRecord,
	RunStore,
	StoredEvent,
} from "../core/run/run-store.ts";
import type { ActiveRun, ProjectInfo } from "../core/run/run-views.ts";
import { statePaths } from "../core/run/state-paths.ts";
import { snapshotEnterpriseSkills } from "../core/skills/skill-package.ts";
import { loadSkillRoots, type Skill } from "../core/skills/skill-registry.ts";
import { channel } from "../utils/channel.ts";
import { type EventLog, eventLogFromEnv } from "../utils/event-log.ts";
import { createLogger } from "../utils/log.ts";
import { redact } from "../utils/redact.ts";
import { createArtifactService } from "./artifact-service.ts";
import {
	executeRun,
	type RunOutcome,
	ServiceSuspended,
} from "./run-execution.ts";

export type { RunOutcome } from "./run-execution.ts";

import {
	type TaskOptions,
	taskOptionsSchema,
} from "../core/config/task-options.ts";
import { PAGE_AMENDMENT_POLICY } from "../workflows/page/policy.ts";
import {
	conversationView,
	forgetConversationHead,
} from "./conversation-memory.ts";
import { resetWorkspace } from "./run-delivery.ts";
import {
	type RunJournal,
	readJournal,
	resumeConfig,
	saveJournal,
} from "./run-journal.ts";
import {
	amendmentFor,
	checkAnswer,
	createQuestionDesk,
	formIdFor,
} from "./run-questions.ts";
import { taskConfiguration } from "./task-options.ts";

interface RunHandle {
	readonly id: string;
	/** Flat event stream; each frame carries its store position once persisted. */
	readonly events: AsyncIterable<StreamedEvent>;
	readonly result: Promise<RunOutcome>;
}

/** A run belongs to one user; an omitted user means "any" for internal callers. */
function ownedBy(record: RunRecord, userId: string | undefined): boolean {
	return userId === undefined || record.userId === userId;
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
			readonly userId?: string;
			readonly task?: TaskOptions;
		},
	): RunHandle;
	/** Save a human-authored correction as a new checked delivery, preserving its parent. */
	revise(
		parentRunId: string,
		input: { text: string; files: readonly Artifact[] },
	): RunHandle;
	/** Local handles and live leases on other workers. A historical status alone is insufficient. */
	activeRuns(userId?: string): readonly ActiveRun[];
	resume(runId: string, userId?: string): Promise<RunHandle>;
	/** Remove node caps and the total deadline from a paused task without starting a model call. */
	removeExecutionLimits(runId: string): Promise<void>;
	/** Only cancel runs this service holds; the terminal state still comes from the run itself. */
	cancel(runId: string, userId?: string): boolean;
	history(limit?: number, userId?: string): readonly RunRecord[];
	/** Persisted events after `afterSeq`; a reconnecting client resumes here. */
	eventsSince(
		id: string,
		afterSeq: number,
		limit?: number,
	): readonly StoredEvent[];
	/** Cheap status read for a polling client. */
	status(id: string, userId?: string): RunRecord["status"] | undefined;
	/** A full load starts at `afterSeq = -1`; a poll passes the previous `cursor`. */
	load(
		id: string,
		userId?: string,
		afterSeq?: number,
	): Promise<
		| {
				record: RunRecord;
				events: RenderingEvent[];
				cursor: number;
				conversation?: {
					parentRunId?: string;
					task?: TaskOptions;
					turns: { id: string; input: string; answers: readonly string[] }[];
				};
		  }
		| undefined
	>;
	/** Projects for one user, pinned first. */
	projects(userId?: string): Promise<readonly ProjectInfo[]>;
	createProject(name: string, userId?: string): Promise<ProjectInfo>;
	updateProject(
		slug: string,
		patch: { readonly name?: string; readonly pinned?: boolean },
		userId?: string,
	): Promise<ProjectInfo>;
	/** Stops live runs in the project, then removes every run and the project directory. */
	deleteProject(
		slug: string,
		userId?: string,
	): Promise<{ readonly runs: number }>;
	updateThread(
		id: string,
		patch: { readonly title?: string | null; readonly pinned?: boolean },
		userId?: string,
	): Promise<{
		readonly id: string;
		readonly title: string | null;
		readonly pinned: boolean;
	}>;
	/** Deletes every run in the thread, including the root and its follows. */
	deleteThread(id: string, userId?: string): Promise<{ readonly runs: number }>;
	readArtifact(
		name: string,
		project?: string,
		userId?: string,
	): Promise<string>;
	/**
	 * Project artifact listing.
	 *
	 * Carries the producing runId and time so the UI can tell this round's files from leftovers.
	 */
	listArtifacts(
		project: string,
		userId?: string,
	): Promise<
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
		config.skillPolicy.publisher,
	);
	const current = { config, skills };
	const workerId = workerIdentity();
	// The browser cap and the run queue belong to the process, not to a task: both are set once at
	// composition and stay for the lifetime of the service.
	// The browser cap is a machine budget: split it across workers so N workers do not start
	// N × browserConcurrency Chrome processes at once.
	const workers = Math.max(1, Number(process.env.RENDERING_WORKERS) || 1);
	limitBrowsers(Math.max(1, Math.ceil(config.browserConcurrency / workers)));
	const scheduler = createRunScheduler(config.maxConcurrentRuns);

	// Pending questions live here: the workflow waits, the HTTP side answers.
	const questions = createQuestionDesk({ store });
	// Per-user-project queue, used to report "queued, position 2".
	const queues = new Map<string, string[]>();
	const active = new Map<
		string,
		{
			id: string;
			project: string;
			userId: string;
			status: "queued" | "running" | "paused";
			controller: AbortController;
		}
	>();
	const running = new Set<Promise<RunOutcome>>();
	const preparing = new Set<Promise<unknown>>();
	let closing: Promise<void> | undefined;
	const recovered = new Map<string, RunJournal>();
	const updatingLimits = new Set<string>();
	// Deletion awaits the run's own terminal transition; the ActiveRun map alone cannot be awaited.
	const handles = new Map<string, Promise<RunOutcome>>();

	const reap = () => {
		const error = "执行进程已退出，任务未完成";
		for (const runId of store.reapExpired(
			Date.now(),
			workerId,
			error,
			LEASE_MS * 2,
		)) {
			store.appendEvent(runId, { type: "run:fail", error });
			logger.warn("run reaped", { run: runId });
		}
	};
	reap();
	const reaper = setInterval(reap, 30_000);
	reaper.unref();
	const resumer = setInterval(() => {
		for (const runId of [...recovered.keys()]) resumeAnswered(runId);
	}, 500);
	resumer.unref();

	for (const record of store.recoverable(workerId, 10000)) {
		const journal = await readJournal(store, record.id);
		if (!journal) continue;
		if (!store.claim(record.id, workerId, LEASE_MS, Date.now())) continue;
		const savedForm = journal.form;
		const recoveryVersion = store.eventCount(record.id);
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
				? amendmentFor(accepted.formId, accepted.answers, PAGE_AMENDMENT_POLICY)
				: undefined;
		const next = {
			...journal,
			form,
			resume: true,
			...(amendment ? { amendment } : {}),
		};
		await saveJournal(store, next);
		recovered.set(record.id, next);
		store.pause(record.id);
		store.release(record.id, workerId);
		if (!journal.form || wasAnswered)
			store.appendEvent(record.id, {
				type: "question:asked",
				formId: formIdFor(record.id, form),
				form: form.id,
				title: form.title,
				questions: form.questions,
			});
		store.appendEvent(record.id, {
			type: "run:paused",
			reason: "服务已重启，等待明确恢复",
		});
	}

	/**
	 * Clarification loop: prefer events (HTTP clients answer),
	 * and fall back to the transport's own mechanism (CLI readline) when no client takes over.
	 * On timeout the question is skipped so a run never hangs.
	 */
	const buildAnswerer = (
		runId: string,
		bus: EventBus,
		signal: AbortSignal,
		fallback:
			| ((form: QuestionForm) => Promise<Answers | undefined>)
			| undefined,
		durable = false,
	) => {
		return (form: QuestionForm) =>
			questions.ask({ runId, form, bus, signal, fallback, durable });
	};

	function start(
		text: string,
		options?: {
			readonly signal?: AbortSignal;
			readonly project?: string;
			readonly userId?: string;
			readonly task?: TaskOptions;
		},
		restored?: RunJournal,
		revision?: { parentRunId: string; files: readonly Artifact[] },
	): RunHandle {
		if (closing) throw new Error("应用服务正在关闭，无法开始新的设计");
		const skills = restored?.skills ?? current.skills;
		const task = taskOptionsSchema.parse(restored?.task ?? options?.task ?? {});
		if (
			!restored &&
			task.conversation !== "new" &&
			[...active.values()].some(
				(run) =>
					run.project === slugify(options?.project ?? "default") &&
					run.userId === (options?.userId ?? "default") &&
					run.status === "paused",
			)
		)
			throw new Error("该会话正在等待人工确认，请先回答确认卡片，或开始新会话");
		if (
			!restored &&
			task.conversation !== "new" &&
			[...recovered.values()].some(
				(run) =>
					run.project === slugify(options?.project ?? "default") &&
					(store.get(run.id)?.userId ?? "default") ===
						(options?.userId ?? "default"),
			)
		)
			throw new Error("该会话有待恢复的任务，请先回答恢复卡片，或开始新会话");
		const baseConfig: RenderingConfig = restored
			? {
					...resumeConfig(current.config, restored.config),
					runtime:
						restored.runtimeId === "pi"
							? createPiRuntime({
									cwd: restored.config.rootDir,
									agentDir: restored.config.agentDir,
									...(restored.config.models === undefined
										? {}
										: {
												models: restored.config.models,
												modelsPath: join(
													restored.assetRoot,
													"models/models.json",
												),
											}),
									...(restored.config.thinkingLevel
										? { thinkingLevel: restored.config.thinkingLevel }
										: {}),
								})
							: current.config.runtime,
				}
			: current.config;
		const config = restored
			? baseConfig
			: taskConfiguration(baseConfig, task, skills);
		const id = restored?.id ?? randomUUID();
		if (active.has(id)) throw new Error("任务已在执行，不能重复恢复");
		const projectSlug =
			restored?.project ?? slugify(options?.project ?? "default");
		const userId = restored
			? (store.get(id)?.userId ?? "default")
			: (options?.userId ?? "default");
		if (!restored && deleting.has(`${userId}/${projectSlug}`))
			throw new Error("项目正在删除，请稍后重试");
		const bus = createEventBus();
		const stream = channel<StreamedEvent>();
		const startedAt = Date.now();
		const controller = new AbortController();
		const control = {
			id,
			project: projectSlug,
			userId,
			status: "queued" as "queued" | "running" | "paused",
			controller,
		};
		const externalAbort = () => controller.abort(options?.signal?.reason);
		options?.signal?.addEventListener("abort", externalAbort, { once: true });
		if (options?.signal?.aborted) externalAbort();

		const queueKey = `${userId}/${projectSlug}`;
		const ahead = queues.get(queueKey) ?? [];
		if (!restored)
			store.create({
				id,
				project: projectSlug,
				userId,
				workflow: revision ? "code-revision" : config.workflow,
				input: text,
				startedAt,
				// Never "running" before a lease exists: a worker killed between create and claim
				// must leave a visibly queued row, not a phantom execution.
				status: "queued",
			});
		queues.set(queueKey, [...ahead, id]);
		logger.debug("run queued", { run: id, project: projectSlug });
		active.set(id, control);
		bus.subscribe((event) => {
			eventLog?.record(id, event);
			// Streaming deltas and live thinking serve the open page only: they are not persisted,
			// and a turn event carries the final thinking text for replay.
			if (event.type === "agent:delta" || event.type === "agent:thinking") {
				stream.push(event);
				return;
			}
			// Persist first: the SSE frame carries the same position a replay would, so a client
			// that reconnects with Last-Event-ID never re-applies or skips an event.
			stream.push({ ...event, seq: store.appendEvent(id, event) });
		});

		if (ahead.length > 0) {
			bus.emit({
				type: "run:queued",
				position: ahead.length,
				project: projectSlug,
			});
		}

		let workspacePath = restored?.workspace ?? "";

		const work = (async (): Promise<RunOutcome> => {
			// The journal lives with the run: `executeRun` takes it in and hands it back on pause.
			let journal = restored;
			let heartbeat: NodeJS.Timeout | undefined;
			const disown = () => {
				if (heartbeat !== undefined) {
					clearInterval(heartbeat);
					heartbeat = undefined;
				}
				store.release(id, workerId);
			};
			const own = async () => {
				if (heartbeat !== undefined) return;
				const claimed = await claimRun({
					store,
					id,
					owner: workerId,
					signal: controller.signal,
				});
				if (claimed === "cancelled") throw new RunCancelled();
				// The row finished while this process waited for the project: another worker ran it.
				if (claimed === "ended")
					throw new Error("任务已在其他进程结束，请刷新任务列表");
				heartbeat = setInterval(() => {
					const state = store.heartbeat(id, workerId, LEASE_MS, Date.now());
					if (!state.alive)
						controller.abort(
							new Error("任务租约已失效，另一个进程接管了这个任务"),
						);
					else if (state.cancelRequested) controller.abort(new RunCancelled());
				}, HEARTBEAT_MS);
				heartbeat.unref();
			};
			// Serialise per project: ledger and dist are single-writer, so concurrency overwrites.
			const opening = openProject(
				join(config.workspaceRoot, "users", userId),
				projectSlug,
			);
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

			try {
				while (true) {
					// The lease is the project lock: `claim` refuses a second live run for the same
					// user and project, and its 30s heartbeat is the only liveness signal a worker
					// that died cannot fake.
					controller.signal.throwIfAborted();
					await own();
					const outcome = await scheduler.schedule({
						id,
						signal: controller.signal,
						onQueued: (position) => {
							control.status = "queued";
							store.markQueued(id);
							bus.emit({
								type: "run:queued",
								position,
								project: projectSlug,
							});
						},
						task: async () => {
							controller.signal.throwIfAborted();
							control.status = "running";
							store.markRunning(id);
							return executeRun({
								id,
								text,
								project,
								projectSlug,
								workspacePath,
								revision,
								skills,
								baseConfig,
								task,
								config,
								journal,
								store,
								bus,
								controller,
								artifacts,
								logger,
								questions,
								isClosing: () => closing !== undefined,
							});
						},
					});
					if (!("paused" in outcome)) return outcome;
					journal = outcome.journal;
					control.status = "paused";
					store.pause(id);
					disown();
					queues.set(
						queueKey,
						(queues.get(queueKey) ?? []).filter((item) => item !== id),
					);
					bus.emit({ type: "run:paused", reason: outcome.paused.title });
					const answers = await buildAnswerer(
						id,
						bus,
						controller.signal,
						baseConfig.answerer,
						true,
					)(outcome.paused);
					if (closing) throw new ServiceSuspended();
					const latestJournal = await readJournal(store, id);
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
					const amendment = amendmentFor(
						formIdFor(id, outcome.paused),
						answers,
						PAGE_AMENDMENT_POLICY,
					);
					if (journal && amendment) journal = { ...journal, amendment };
					if (journal) {
						journal = { ...journal, resume: true };
						delete journal.form;
						await saveJournal(store, journal);
					}
					control.status = "queued";
					queues.set(queueKey, [...(queues.get(queueKey) ?? []), id]);
					bus.emit({ type: "run:resumed" });
				}
			} finally {
				disown();
			}
		})();
		// Cancel is immediate while waiting for a slot; a running task settles only after the workflow acknowledges it.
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
					const recorded = cancelled
						? store.cancel(id, { endedAt: Date.now(), error: message })
						: store.fail(id, { endedAt: Date.now(), error: message });
					if (recorded)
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
				const remaining = (queues.get(queueKey) ?? []).filter(
					(runId) => runId !== id,
				);
				if (remaining.length) queues.set(queueKey, remaining);
				else queues.delete(queueKey);
				questions.resolve(id, undefined);
				active.delete(id);
				stream.close();
			});
		handles.set(id, result);
		void result.then(
			() => handles.delete(id),
			() => handles.delete(id),
		);
		running.add(result);
		void result.then(
			() => running.delete(result),
			() => running.delete(result),
		);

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
		const pending = questions.pending(runId);
		const saved = recovered.get(runId)?.form;
		// A question asked by another worker is still answerable here: rebuild it from the store.
		const stored =
			pending?.form === undefined && saved === undefined
				? store.pendingQuestion(runId)
				: undefined;
		return checkAnswer({ runId, answers, formId, pending, saved, stored });
	}
	/**
	 * A paused run waits in the journal, not in a process. The sweep looks for answers to the
	 * form this worker recovered, so an answer posted to any worker still resumes exactly one run.
	 */
	const resumeAnswered = (runId: string) => {
		const journal = recovered.get(runId);
		if (journal?.form === undefined) return;
		const formId = formIdFor(runId, journal.form);
		const answers = store.answerTo(runId, formId);
		if (answers === undefined) return;
		const record = store.get(runId);
		if (record?.status !== "paused") {
			recovered.delete(runId);
			return;
		}
		// The lease is free while paused; claim before rebuilding so one run cannot start twice.
		if (!store.claim(runId, workerId, LEASE_MS, Date.now())) return;
		recovered.delete(runId);
		if (answers.decision?.trim() === "停止") {
			store.cancel(runId, { endedAt: Date.now(), error: "用户停止任务" });
			store.appendEvent(runId, {
				type: "run:cancelled",
				reason: "用户停止任务",
			});
			return;
		}
		const amendment = amendmentFor(formId, answers, PAGE_AMENDMENT_POLICY);
		const resumed = start(
			journal.text,
			{ project: journal.project, userId: record.userId },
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
	};

	const deleting = new Set<string>();
	const terminal = new Set<RunRecord["status"]>([
		"done",
		"failed",
		"cancelled",
	]);
	const userRoot = (userId: string) =>
		join(current.config.workspaceRoot, "users", userId);
	// Project slugs become directory names; never let a URL segment escape the user root.
	const validProjectSlug = (slug: string) =>
		/^[\p{Letter}\p{Number}_-]+$/u.test(slug);

	/** The thread root is the first turn's run id; a standalone run is its own thread. */
	const threadRootOf = (record: RunRecord): string => {
		const memory = store.memories([record.id]).get(record.id);
		return memory?.type === "run:memory" && memory.turns[0]
			? memory.turns[0].id
			: (record.threadId ?? record.id);
	};

	/** Attach the derived thread identity and its saved title/pin to history rows. */
	const enrichThreads = (records: readonly RunRecord[]): RunRecord[] => {
		// One query for the whole page instead of ten events per row.
		const memories = store.memories(records.map((record) => record.id));
		const normalized = records.map((record) => {
			const memory = memories.get(record.id);
			return memory?.type === "run:memory" && memory.turns[0]
				? {
						...record,
						threadId: memory.turns[0].id,
						threadInput: memory.turns[0].input,
					}
				: { ...record, threadId: record.threadId ?? record.id };
		});
		const userId = normalized[0]?.userId;
		if (userId === undefined || normalized.length === 0) return normalized;
		const ids = [
			...new Set(
				normalized
					.map((record) => record.threadId)
					.filter((id): id is string => id !== undefined),
			),
		];
		const meta = store.threads(ids, userId);
		return normalized.map((record) => {
			const info = record.threadId ? meta.get(record.threadId) : undefined;
			if (info === undefined) return record;
			return {
				...record,
				...(info.title === null ? {} : { threadTitle: info.title }),
				...(info.pinned ? { threadPinned: true } : {}),
			};
		});
	};

	const projectInfo = async (
		slug: string,
		userId: string,
	): Promise<ProjectInfo> => {
		const manifest = await readProjectManifest(join(userRoot(userId), slug));
		return {
			slug,
			name: manifest?.name ?? (slug === "default" ? "默认项目" : slug),
			pinned: manifest?.pinned ?? false,
			updatedAt: manifest?.updatedAt ?? "",
			runs: store.countByProject(slug, userId),
		};
	};

	/** Remove the project's current delivery only when it belongs to a deleted thread. */
	const forgetProjectDelivery = async (
		projectDir: string,
		deleted: ReadonlySet<string>,
	): Promise<void> => {
		const pointer = join(projectDir, "delivery.json");
		try {
			const delivery = JSON.parse(await readFile(pointer, "utf8")) as {
				runId?: unknown;
			};
			if (typeof delivery.runId === "string" && deleted.has(delivery.runId)) {
				await rm(pointer, { force: true });
				await rm(join(projectDir, "artifacts"), {
					recursive: true,
					force: true,
				});
			}
		} catch {
			// A missing or unreadable pointer must not block deleting the conversation.
		}
	};

	const waitForStopped = async (ids: readonly string[]): Promise<void> => {
		const deadline = Date.now() + 30_000;
		const pending = ids
			.map((id) => handles.get(id))
			.filter((handle): handle is Promise<RunOutcome> => handle !== undefined);
		if (pending.length > 0) {
			let timer: NodeJS.Timeout | undefined;
			try {
				await Promise.race([
					Promise.allSettled(pending),
					new Promise<never>((_, reject) => {
						timer = setTimeout(
							() => reject(new Error("任务正在停止，请稍后重试")),
							Math.max(0, deadline - Date.now()),
						);
					}),
				]);
			} finally {
				if (timer !== undefined) clearTimeout(timer);
			}
		}
		// Another worker's row stops on its next heartbeat, so no local handle exists to await.
		while (
			ids.some((id) => {
				const status = store.get(id)?.status;
				return status !== undefined && !terminal.has(status);
			})
		) {
			if (Date.now() >= deadline) throw new Error("任务正在停止，请稍后重试");
			await new Promise<void>((resolve) => setTimeout(resolve, 200));
		}
	};

	/** Cancel asks the run to stop; deletion may only proceed once every row is terminal. */
	const stopForDeletion = async (
		ids: readonly string[],
		reason: string,
	): Promise<void> => {
		for (const id of ids) {
			const control = active.get(id);
			if (control !== undefined) {
				control.controller.abort(new RunCancelled());
				continue;
			}
			const record = store.get(id);
			if (record === undefined) continue;
			if (record.status === "paused") {
				recovered.delete(id);
				store.requestCancel(id);
				store.cancel(id, { endedAt: Date.now(), error: reason });
				store.appendEvent(id, { type: "run:cancelled", reason });
				continue;
			}
			// Another worker's live row observes the flag on its next heartbeat.
			if (!terminal.has(record.status) && store.owner(id) !== null)
				store.requestCancel(id);
		}
		await waitForStopped(ids);
		const live = ids.filter((id) => {
			const status = store.get(id)?.status;
			return status !== undefined && !terminal.has(status);
		});
		if (live.length > 0) throw new Error("任务仍在停止，请稍后重试");
	};

	return {
		validateAnswer,
		revise(parentRunId, input) {
			const parent = store.get(parentRunId);
			if (parent?.status !== "done")
				throw new Error("代码修订必须基于已交付的版本");
			if (!input.text.trim()) throw new Error("代码修订需要说明修改内容");
			const names = new Set<string>();
			let entry: string | undefined;
			for (const file of input.files) {
				assertArtifactName(file.name);
				if (names.has(file.name)) throw new Error("修订文件名重复");
				names.add(file.name);
				if (file.name.includes("/") && !file.name.startsWith("assets/"))
					throw new Error("代码修订只接受根目录页面与 assets 资源");
				if (!file.name.includes("/") && file.kind === "html") {
					if (entry !== undefined)
						throw new Error("代码修订只能提供一个根目录 HTML 页面");
					if (typeof file.contents !== "string")
						throw new Error("页面必须提供 HTML 文本");
					entry = file.name;
				}
			}
			if (entry === undefined) throw new Error("代码修订缺少根目录 HTML 页面");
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
				const saved = await readJournal(store, id);
				if (!saved) throw new Error("任务缺少可恢复的执行快照");
				if (store.get(id)?.status !== "paused")
					throw new Error("任务状态已变化，请稍后重试");
				const next = {
					...saved,
					nodeLimitsDisabled: true,
					runTimeoutDisabled: true,
				};
				await saveJournal(store, next);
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
				next.skillPolicy.publisher,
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

		activeRuns(userId) {
			const leased = closing ? [] : store.leasedRuns(Date.now(), userId);
			const live = new Map(leased.map((run) => [run.id, run]));
			// A locally queued task is controllable even before it can claim the project.
			for (const {
				id,
				project,
				userId: owner,
				status,
				controller,
			} of active.values()) {
				if (userId !== undefined && owner !== userId) continue;
				live.set(id, {
					id,
					project,
					userId: owner,
					status,
					cancelRequested:
						controller.signal.aborted || live.get(id)?.cancelRequested === true,
				});
			}
			return [...live.values()];
		},

		cancel(runId, userId) {
			const known = store.get(runId);
			if (known !== undefined && !ownedBy(known, userId)) return false;
			const control = active.get(runId);
			if (!control) {
				const record = store.get(runId);
				// A paused run has no heartbeat to observe a flag: stop it here so the worker
				// waiting on its answer card sees the cancellation on its next poll.
				if (record?.status === "paused") {
					store.requestCancel(runId);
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
				// Another worker's live run: it sees the flag on its next heartbeat. A row
				// without an owner is history the reaper settles, not something this service can
				// stop; a paused run is handled above because no heartbeat observes its flag.
				if (
					record !== undefined &&
					!["done", "failed", "cancelled"].includes(record.status) &&
					store.owner(runId) !== null
				) {
					store.requestCancel(runId);
					return true;
				}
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
		async resume(id, userId) {
			const journal = recovered.get(id) ?? (await readJournal(store, id));
			const record = store.get(id);
			if (
				!journal ||
				!record ||
				!ownedBy(record, userId) ||
				record.status === "done" ||
				record.status === "cancelled"
			)
				throw new Error("该任务没有可恢复的检查点");
			recovered.delete(id);
			store.markQueued(id);
			return start(
				journal.text,
				{ project: journal.project },
				{ ...journal, resume: true },
			);
		},

		history(limit = 20, userId) {
			return enrichThreads(
				store.list(limit, userId === undefined ? undefined : { userId }),
			);
		},

		eventsSince(id, afterSeq, limit) {
			return store.eventsSince(id, afterSeq, limit);
		},

		status(id, userId) {
			const record = store.get(id);
			return record !== undefined && ownedBy(record, userId)
				? record.status
				: undefined;
		},

		async load(id, userId, afterSeq = -1) {
			const record = store.get(id);
			if (!record || !ownedBy(record, userId)) return undefined;
			const page = store.eventsSince(id, afterSeq, 100000);
			const events = page.map((entry) => entry.event);
			const cursor = page.at(-1)?.seq ?? afterSeq;
			// A poll already holds the thread identity; only a full load rebuilds the conversation.
			if (afterSeq >= 0) return { record, events, cursor };
			const conversation = await conversationView(current.config.rootDir, id);
			const threaded =
				conversation?.turns[0] === undefined
					? record
					: {
							...record,
							threadId: conversation.turns[0].id,
							threadInput: conversation.turns[0].input,
						};
			return {
				record: enrichThreads([threaded])[0] ?? threaded,
				events,
				cursor,
				...(conversation ? { conversation } : {}),
			};
		},

		async projects(userId = "default") {
			const manifests = await listProjectDirs(userRoot(userId));
			const counts = store.countsByProject(userId);
			const listed = new Set(manifests.map((project) => project.slug));
			const projects: ProjectInfo[] = manifests.map((project) => ({
				slug: project.slug,
				name: project.name,
				pinned: project.pinned,
				updatedAt: project.updatedAt,
				runs: counts.get(project.slug) ?? 0,
			}));
			// A run always creates its directory, but history can predate project manifests.
			for (const [slug, runs] of counts) {
				if (listed.has(slug)) continue;
				projects.push({
					slug,
					name: slug === "default" ? "默认项目" : slug,
					pinned: false,
					updatedAt: "",
					runs,
				});
			}
			return projects.sort(
				(a, b) =>
					Number(b.pinned) - Number(a.pinned) ||
					b.updatedAt.localeCompare(a.updatedAt) ||
					a.name.localeCompare(b.name),
			);
		},

		async createProject(name, userId = "default") {
			const trimmed = name.trim();
			if (trimmed.length === 0) throw new Error("项目名称不能为空");
			if (trimmed.length > 40) throw new Error("项目名称不能超过 40 个字符");
			const root = userRoot(userId);
			const slug = slugify(trimmed);
			if (
				existsSync(join(root, slug)) ||
				store.countByProject(slug, userId) > 0
			)
				throw new Error("同名项目已存在");
			const project = await openProject(root, trimmed);
			return projectInfo(project.slug, userId);
		},

		async updateProject(slug, patch, userId = "default") {
			if (!validProjectSlug(slug)) throw new Error("项目不存在");
			const root = userRoot(userId);
			const dir = join(root, slug);
			const records = store.list(100000, { project: slug, userId });
			const manifest = await readProjectManifest(dir);
			if (manifest === undefined && records.length === 0)
				throw new Error("项目不存在");
			const name =
				patch.name === undefined
					? (manifest?.name ?? (slug === "default" ? "默认项目" : slug))
					: patch.name.trim();
			if (name.length === 0) throw new Error("项目名称不能为空");
			if (name.length > 40) throw new Error("项目名称不能超过 40 个字符");

			let nextSlug = slug;
			let nextDir = dir;
			if (patch.name !== undefined && slugify(name) !== slug) {
				if (records.some((record) => !terminal.has(record.status)))
					throw new Error("项目中有任务正在执行，暂时不能修改");
				nextSlug = slugify(name);
				nextDir = join(root, nextSlug);
				if (existsSync(nextDir) || store.countByProject(nextSlug, userId) > 0)
					throw new Error("同名项目已存在");
				await mkdir(dir, { recursive: true });
				await rename(dir, nextDir);
				store.renameProject(slug, nextSlug, userId);
				store.renamePreviewProject(userId, slug, nextSlug);
			}
			const pinned = patch.pinned ?? manifest?.pinned ?? false;
			await mkdir(nextDir, { recursive: true });
			await writeProjectManifest(nextDir, {
				slug: nextSlug,
				name,
				pinned,
			});
			return projectInfo(nextSlug, userId);
		},

		async deleteProject(slug, userId = "default") {
			if (!validProjectSlug(slug)) throw new Error("项目不存在");
			const key = `${userId}/${slug}`;
			if (deleting.has(key)) throw new Error("项目正在删除，请稍后重试");
			const dir = join(userRoot(userId), slug);
			const records = store.list(100000, { project: slug, userId });
			if (!existsSync(dir) && records.length === 0)
				throw new Error("项目不存在");
			deleting.add(key);
			try {
				const ids = records.map((record) => record.id);
				await stopForDeletion(ids, "项目已删除");
				store.deleteByProject(slug, userId);
				store.deleteThreads([
					...new Set([...ids, ...records.map(threadRootOf)]),
				]);
				store.forgetPreviews(userId, slug);
				for (const runId of ids)
					await rm(statePaths(current.config.rootDir).run(runId), {
						recursive: true,
						force: true,
					});
				await rm(dir, { recursive: true, force: true });
				return { runs: ids.length };
			} finally {
				deleting.delete(key);
			}
		},

		async updateThread(id, patch, userId) {
			const record = store.get(id);
			if (record === undefined || !ownedBy(record, userId))
				throw new Error("会话不存在");
			const threadId = threadRootOf(record);
			const current = store.threads([threadId], record.userId).get(threadId);
			let title =
				patch.title === undefined ? (current?.title ?? null) : patch.title;
			if (typeof title === "string") title = title.trim();
			if (title === "") title = null;
			if (title !== null && title.length > 80)
				throw new Error("会话标题不能超过 80 个字符");
			const pinned = patch.pinned ?? current?.pinned ?? false;
			store.setThread(threadId, record.userId, { title, pinned });
			return { id: threadId, title, pinned };
		},

		async deleteThread(id, userId) {
			const root = store.get(id);
			if (root === undefined || !ownedBy(root, userId))
				throw new Error("会话不存在");
			const threadId = threadRootOf(root);
			const records = store.list(100000, {
				project: root.project,
				userId: root.userId,
			});
			const ids = [
				...new Set([
					threadId,
					root.id,
					...records
						.filter((record) => threadRootOf(record) === threadId)
						.map((record) => record.id),
				]),
			];
			await stopForDeletion(ids, "会话已删除");
			store.deleteRuns(ids);
			store.deleteThreads(ids);
			const projectDir = join(userRoot(root.userId), root.project);
			await forgetConversationHead(projectDir, new Set(ids));
			await forgetProjectDelivery(projectDir, new Set(ids));
			for (const runId of ids) {
				await rm(statePaths(current.config.rootDir).run(runId), {
					recursive: true,
					force: true,
				});
				await rm(join(userRoot(root.userId), root.project, ".runs", runId), {
					recursive: true,
					force: true,
				});
			}
			return { runs: ids.length };
		},

		async listArtifacts(project, userId) {
			const manifest = await artifacts.projectManifest(project, userId);
			return manifest.artifacts.map(({ name, bytes, mtime, runId }) => ({
				name,
				bytes,
				mtime,
				runId,
			}));
		},

		pendingQuestion(runId) {
			const pending = questions.pending(runId);
			const form = recovered.get(runId)?.form;
			return pending
				? { formId: pending.formId }
				: form
					? { formId: formIdFor(runId, form) }
					: undefined;
		},

		answer(runId, answers, formId) {
			if (validateAnswer(runId, answers, formId)) return false;
			const record = store.get(runId);
			if (
				record === undefined ||
				["done", "failed", "cancelled"].includes(record.status)
			)
				return false;
			const pending = questions.pending(runId);
			const asked =
				pending !== undefined
					? { formId: pending.formId }
					: store.pendingQuestion(runId);
			if (asked === undefined) return false;
			// A retried POST must not append a second transcript entry for the same card.
			if (store.answerTo(runId, asked.formId) !== undefined) return false;
			// The owning worker still has the promise: it emits the event, which persists it once.
			if (pending !== undefined) {
				pending.resolve(answers, true);
				return true;
			}
			// Every other case is an event: a live owner's poll picks it up, and a run parked in
			// this worker's journal is resumed by the sweep below.
			store.appendEvent(runId, {
				type: "question:answered",
				formId: asked.formId,
				answers,
			});
			return true;
		},

		async readArtifact(name, project, userId) {
			if (project === undefined) throw new Error("读取产物必须指定项目");
			return (await artifacts.readProject(project, name, userId)).toString(
				"utf8",
			);
		},

		close() {
			if (closing) return closing;
			clearInterval(reaper);
			clearInterval(resumer);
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

/**
 * The cluster slot this process occupies.
 *
 * Stable across restarts, so a restarted worker reclaims the runs it left behind instead of
 * waiting for their leases to expire. Unset means a single worker.
 */
function workerIdentity(): string {
	const value = process.env.RENDERING_WORKER_ID?.trim();
	return value !== undefined && value.length > 0 ? value : "0";
}
