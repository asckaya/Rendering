import { join } from "node:path";
import { createPiRuntime } from "../core/agents/pi-adapter.ts";
import { PRODUCT_DIRS } from "../core/config/product-dirs.ts";
import type { RenderingConfig } from "../core/config/spec.ts";
import { loadDeviceProfiles } from "../core/design/devices.ts";
import { resolveDesignProvider } from "../core/design/integrations/index.ts";
import { readAuth } from "../core/infra/auth-storage.ts";
import type { Artifact } from "../core/run/artifacts.ts";
import {
	describeError,
	ExternalServiceError,
	isCancelled,
	isTimeout,
	RunCancelled,
	RunTimedOut,
} from "../core/run/errors.ts";
import type { EventBus } from "../core/run/event-bus.ts";
import { GraphCheckpointer } from "../core/run/graph-checkpointer.ts";
import {
	NodeBudgetExceeded,
	WorkflowPaused,
} from "../core/run/graph-workflow.ts";
import type { openProject } from "../core/run/project.ts";
import type { QuestionForm } from "../core/run/questions.ts";
import { buildReport } from "../core/run/report.ts";
import type { RunStore } from "../core/run/run-store.ts";
import { statePaths } from "../core/run/state-paths.ts";
import { type RunResult, runWorkflow } from "../core/run/workflow.ts";
import { loadWorkflowSpec } from "../core/run/workflow-spec.ts";
import { loadContractRelease } from "../core/skills/contract-release.ts";
import type { Skill } from "../core/skills/skill-registry.ts";
import type { createLogger } from "../utils/log.ts";
import { redact } from "../utils/redact.ts";
import { codeRevisionWorkflow } from "../workflows/code-revision.ts";
import { type PageState, pageWorkflow } from "../workflows/page/index.ts";
import type { createArtifactService } from "./artifact-service.ts";
import {
	completeConversation,
	prepareConversation,
	saveMemory,
} from "./conversation-memory.ts";
import { prepareElementFeedback } from "./element-feedback.ts";
import { deliverRun } from "./run-delivery.ts";
import {
	freezeExecution,
	type RunJournal,
	restoredSpec,
	resumeConfig,
	saveJournal,
} from "./run-journal.ts";
import { stageRunPreview } from "./run-preview.ts";
import type { QuestionDesk } from "./run-questions.ts";
import { formIdFor } from "./run-questions.ts";
import {
	type TaskOptions,
	taskConfiguration,
	taskInput,
} from "./task-options.ts";

/**
 * One execution attempt: takes the run's journal in, hands it back when the workflow pauses.
 * Everything a run needs is explicit here, so the function has no closure over `start`.
 */
export interface RunExecution {
	readonly id: string;
	readonly text: string;
	readonly project: Awaited<ReturnType<typeof openProject>>;
	readonly projectSlug: string;
	readonly workspacePath: string;
	readonly revision:
		| { parentRunId: string; files: readonly Artifact[] }
		| undefined;
	readonly skills: readonly Skill[];
	readonly baseConfig: RenderingConfig;
	readonly task: TaskOptions;
	readonly config: RenderingConfig;
	readonly journal: RunJournal | undefined;
	readonly store: RunStore;
	readonly bus: EventBus;
	readonly controller: AbortController;
	readonly artifacts: ReturnType<typeof createArtifactService>;
	readonly logger: ReturnType<typeof createLogger>;
	readonly questions: QuestionDesk;
	readonly isClosing: () => boolean;
}

export interface RunOutcome {
	readonly id: string;
	readonly result: RunResult<PageState>;
	readonly files: readonly string[];
	/** Working directory for this run: experts write files and run commands here. */
	readonly workspace: string;
}

export class ServiceSuspended extends Error {}

/** A paused run carries the journal forward instead of hiding it in a stack frame. */
export interface PausedRun {
	readonly paused: QuestionForm;
	readonly journal: RunJournal;
}

export async function executeRun(
	input: RunExecution,
): Promise<RunOutcome | PausedRun> {
	const {
		id,
		text,
		project,
		projectSlug,
		workspacePath,
		revision,
		skills,
		baseConfig,
		store,
		bus,
		controller,
		artifacts,
		logger,
		questions,
	} = input;
	let task = input.task;
	let config = input.config;
	let journal = input.journal;
	const conversation = journal
		? { memory: journal.memory, task: journal.task, input: journal.input }
		: await prepareConversation({
				root: config.rootDir,
				workspace: workspacePath,
				projectDir: project.dir,
				id,
				project: projectSlug,
				userId: store.get(id)?.userId ?? "default",
				text,
				task,
				store,
				artifacts,
			});
	task = conversation.task;
	config = journal
		? resumeConfig(config, journal.config)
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
		if (!revision && !journal && spec.engine === "langgraph") {
			journal = await freezeExecution({
				config,
				id,
				project: projectSlug,
				text,
				effectiveInput: [taskInput(conversation.input, task), feedbackContext]
					.filter(Boolean)
					.join("\n\n"),
				task,
				spec,
				skills,
				workspace: workspacePath,
				memory: conversation.memory,
			});
			saveJournal(store, journal);
		}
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
					requestText: text,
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
								continuationReference: join(workspacePath, ".conversation", id),
							}
						: {}),
					theme: config.theme,
					answerer: (form) =>
						questions.ask({
							runId: id,
							form,
							bus,
							signal,
							fallback: config.answerer,
						}),
					designSystem: config.designSystem,
					themeMode: config.themeMode,
					...(task.feedback === undefined
						? {}
						: {
								feedback: task.feedback.map((item) => ({
									file: item.file,
									...(item.uiId === undefined ? {} : { uiId: item.uiId }),
									...(item.region === undefined ? {} : { region: item.region }),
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
				? new GraphCheckpointer(statePaths(config.rootDir).graph(id))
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
							...(journal?.amendment ? { amendment: journal.amendment } : {}),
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
										event.type === "question:answered" && event.formId === key,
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
			snapshotDir: statePaths(config.rootDir).run(id),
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
							id: `retry-${store.eventCount(id)}`,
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
			await saveJournal(store, journal);
			return { paused: form, journal };
		}
		// Redact on the way out: a provider echoing a token must not reach disk, DB or SSE.
		const message = redact(describeError(error));

		logger.warn("run interrupted", {
			run: id,
			error: message,
			...(error instanceof Error && error.stack
				? { stack: redact(error.stack) }
				: {}),
		});

		if (isTimeout(error) || isTimeout(signal.reason)) {
			const timedOut = new RunTimedOut(undefined, config.timeoutMs, {
				cause: error,
			});
			if (store.fail(id, { endedAt: Date.now(), error: timedOut.message }))
				bus.emit({ type: "run:fail", error: timedOut.message });
			throw timedOut;
		}

		if (input.isClosing() && journal) {
			journal = { ...journal, resume: true };
			await saveJournal(store, journal);
			store.pause(id);
			throw new ServiceSuspended();
		}

		// User cancellation is not failure: keep no partial artifacts and record cancelled.
		if (controller.signal.aborted || isCancelled(error)) {
			if (store.cancel(id, { endedAt: Date.now(), error: message }))
				bus.emit({ type: "run:cancelled", reason: message });
			throw new RunCancelled(undefined, { cause: error });
		}

		if (store.fail(id, { endedAt: Date.now(), error: message }))
			bus.emit({ type: "run:fail", error: message });
		throw error;
	}
}

/** Config carries only { id, ref }; the token comes from auth storage or the provider's env var. */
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
