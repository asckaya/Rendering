import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { ExpertConfig } from "../core/config/expert-config";
import { PRODUCT_DIRS } from "../core/config/product-dirs";
import type { RenderingConfig } from "../core/config/spec";
import { THEMES, type ThemeDefinition } from "../core/design/design-tokens";
import { loadDeviceProfiles } from "../core/design/devices";
import { resolveDesignProvider } from "../core/design/integrations/index";
import { readAuth } from "../core/infra/auth-storage";
import {
	describeError,
	isCancelled,
	isTimeout,
	RunCancelled,
	RunTimedOut,
} from "../core/run/errors";
import {
	createEventBus,
	type EventBus,
	type RenderingEvent,
} from "../core/run/event-bus";
import { openProject } from "../core/run/project";
import { withProjectLock } from "../core/run/project-lock";
import { buildReport } from "../core/run/report";
import type { RunRecord, RunStore } from "../core/run/run-store";
import { type RunResult, runWorkflow } from "../core/run/workflow";
import { loadWorkflowSpec } from "../core/run/workflow-spec";
import { loadSkillRoots, type Skill } from "../core/skills/skill-registry";
import { channel } from "../utils/channel";
import { type EventLog, eventLogFromEnv } from "../utils/event-log";
import { createLogger } from "../utils/log";
import { redact } from "../utils/redact";
import { type PageState, pageWorkflow } from "../workflows/page/index";
import { createArtifactService } from "./artifact-service";
import { prepareElementFeedback } from "./element-feedback";
import { deliverRun, resetWorkspace } from "./run-delivery";
import {
	type TaskOptions,
	taskConfiguration,
	taskInput,
	taskOptionsSchema,
} from "./task-options";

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
	readonly status: "queued" | "running";
	readonly cancelRequested: boolean;
}

/** Question wait limit: on timeout the question is skipped so a run never hangs. */
const QUESTION_TIMEOUT_MS = 15 * 60_000;

/** One pending question; the HTTP side resolves it through answer(). */
interface PendingQuestion {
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
	/** Tasks actually held by this service; a historical "running" does not imply a live handle. */
	activeRuns(): readonly ActiveRun[];
	/** Only cancel runs this service holds; the terminal state still comes from the run itself. */
	cancel(runId: string): boolean;
	history(limit?: number): readonly RunRecord[];
	load(
		id: string,
	): Promise<{ record: RunRecord; events: RenderingEvent[] } | undefined>;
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
	/** Resolve a pending question; returns false when nothing is pending. */
	answer(runId: string, answers: Readonly<Record<string, string>>): boolean;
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
	const skills = await loadSkillRoots(config.skillRoots);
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
			status: "queued" | "running";
			controller: AbortController;
		}
	>();
	const running = new Set<Promise<RunOutcome>>();
	const preparing = new Set<Promise<unknown>>();
	let closing: Promise<void> | undefined;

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
					form: import("../core/run/questions").QuestionForm,
			  ) => Promise<import("../core/run/questions").Answers | undefined>)
			| undefined,
	) => {
		return async (form: import("../core/run/questions").QuestionForm) => {
			const formId = `${form.id}-${runId.slice(0, 8)}`;
			bus.emit({
				type: "question:asked",
				formId,
				title: form.title,
				questions: form.questions,
			});

			const answers = await new Promise<Record<string, string> | undefined>(
				(resolve, reject) => {
					const complete = (value: Record<string, string> | undefined) => {
						clearTimeout(timer);
						signal.removeEventListener("abort", aborted);
						pendingQuestions.delete(runId);
						resolve(value);
					};
					const aborted = () => {
						complete(undefined);
					};
					const timer = setTimeout(() => {
						bus.emit({
							type: "question:skipped",
							formId,
							reason: "等待回答超时",
						});
						complete(undefined);
					}, QUESTION_TIMEOUT_MS);

					pendingQuestions.set(runId, {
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

			bus.emit({ type: "question:answered", formId, answers });
			return answers;
		};
	};

	return {
		artifacts,
		configuration: () => current.config,
		async configure(next) {
			const nextSkills = await loadSkillRoots(next.skillRoots);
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
			if (!control) return false;
			control.controller.abort(new RunCancelled());
			return true;
		},

		run(text, options) {
			if (closing) throw new Error("应用服务正在关闭，无法开始新的设计");
			const skills = current.skills;
			const task = taskOptionsSchema.parse(options?.task ?? {});
			const config = taskConfiguration(current.config, task, skills);
			const id = randomUUID();
			const projectSlug = options?.project ?? "default";
			const bus = createEventBus();
			const stream = channel<RenderingEvent>();
			const startedAt = Date.now();
			const controller = new AbortController();
			const control = {
				id,
				project: projectSlug,
				status: "queued" as "queued" | "running",
				controller,
			};
			const externalAbort = () => controller.abort(options?.signal?.reason);
			options?.signal?.addEventListener("abort", externalAbort, { once: true });
			if (options?.signal?.aborted) externalAbort();

			const ahead = queues.get(projectSlug) ?? [];
			store.create({
				id,
				project: projectSlug,
				workflow: config.workflow,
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

			let workspacePath = "";

			const work = (async (): Promise<RunOutcome> => {
				// Serialise per project: ledger and dist are single-writer, so concurrency overwrites.
				const opening = openProject(config.workspaceRoot, projectSlug);
				preparing.add(opening);
				void opening.then(
					() => preparing.delete(opening),
					() => preparing.delete(opening),
				);
				const project = await opening;
				workspacePath = project.dir;
				controller.signal.throwIfAborted();

				return withProjectLock(project.dir, async () => {
					// An item cancelled while queued must not enter the workflow when its turn comes.
					controller.signal.throwIfAborted();
					// Keep the executing entry until it really ends so later tasks can see they are still queued.
					control.status = "running";
					store.markRunning(id);
					logger.info("run started", { run: id, project: projectSlug });

					return executeRun(project);
				});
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
					if (status === "queued" || status === "running") {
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
				const timeout = AbortSignal.timeout(config.timeoutMs);
				const signal = AbortSignal.any([timeout, controller.signal]);

				try {
					signal.throwIfAborted();
					// The run owns its scratch files: nothing from the previous run may be read as
					// this run's structure, spec or delivery.
					await resetWorkspace(project.dir, project.artifactsDir);
					const feedbackContext = task.feedback?.length
						? await prepareElementFeedback({
								feedback: task.feedback,
								project: projectSlug,
								workspace: project.dir,
								runId: id,
								config,
								store,
							})
						: "";
					signal.throwIfAborted();
					if (task.feedback?.length)
						bus.emit({ type: "run:feedback", feedback: task.feedback });
					const spec = await loadWorkflowSpec(
						config.workflowDir,
						config.workflow,
					);
					const devices = await loadDeviceProfiles(
						join(config.rootDir, PRODUCT_DIRS.devices),
					);

					const workflow = pageWorkflow({
						...(spec === undefined ? {} : { spec }),
						experts: config.experts,
						skills: [...skills],
						target: config.target,
						...(config.designSource === undefined
							? {}
							: { designSource: config.designSource }),
						outputDir: project.artifactsDir,
						theme: config.theme,
						answerer: buildAnswerer(id, bus, signal, config.answerer),
						designSystem: config.designSystem,
						themeMode: config.themeMode,
						...(task.feedback === undefined
							? {}
							: {
									feedback: task.feedback.map((item) => ({
										file: item.file,
										uiId: item.uiId,
										comment: item.comment,
									})),
								}),
						...(config.template === undefined
							? {}
							: { template: config.template }),
						designSystemRoot: join(config.rootDir, PRODUCT_DIRS.designSystems),
						templateRoot: join(config.rootDir, PRODUCT_DIRS.templates),
						standardsRoot: join(config.rootDir, PRODUCT_DIRS.standards),
						policiesRoot: join(config.rootDir, PRODUCT_DIRS.policies),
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

					const outcome = await runWorkflow(workflow, {
						input: [taskInput(text, task), feedbackContext]
							.filter(Boolean)
							.join("\n\n"),
						runtime: config.runtime,
						rules: config.rules,
						bus,
						signal,
						timeoutMs: config.timeoutMs,
						workspace: project.dir,
					});
					signal.throwIfAborted();

					return await deliverRun({
						id,
						result: outcome,
						workspace: workspacePath,
						artifactsDir: project.artifactsDir,
						snapshotDir: join(config.rootDir, ".rendering", "runs", id),
						summary: buildReport(outcome.state.findings).summary,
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
		},

		history(limit = 20) {
			return store.list(limit);
		},

		async load(id) {
			const record = store.get(id);
			if (!record) return undefined;
			return { record, events: [...store.events(id)] };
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
			return pending === undefined ? undefined : { formId: pending.formId };
		},

		answer(runId, answers) {
			const pending = pendingQuestions.get(runId);
			if (pending === undefined) return false;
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
			closing = Promise.allSettled([...running, ...preparing]).then(
				async () => {
					await eventLog?.close();
					return store.close();
				},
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
