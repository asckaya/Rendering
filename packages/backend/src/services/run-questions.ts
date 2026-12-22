import { createHash } from "node:crypto";
import type { AmendmentPolicy } from "../core/run/amendment.ts";
import { RunCancelled } from "../core/run/errors.ts";
import type { EventBus } from "../core/run/event-bus.ts";
import type { Answers, QuestionForm } from "../core/run/questions.ts";
import type { RunStore } from "../core/run/run-store.ts";

/** Question wait limit: on timeout the question is skipped so a run never hangs. */
const QUESTION_TIMEOUT_MS = 15 * 60_000;

export function formIdFor(runId: string, form: QuestionForm): string {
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

export function amendmentFor(
	formId: string,
	answers: Answers,
	policy: AmendmentPolicy,
): { id: string; nodes: string[]; answers: Answers } | undefined {
	const action = answers.decision?.trim();
	const repairing =
		action !== undefined && policy.repairActions.includes(action);
	const modifying =
		action !== undefined && policy.modifyActions.includes(action);
	if (!repairing && !modifying) return undefined;
	const selected = (answers.scope ?? "")
		.split("\n")
		.flatMap((name) => (policy.scope[name] ? [policy.scope[name]] : []));
	return {
		id: createHash("sha256")
			.update(formId + JSON.stringify(answers))
			.digest("hex"),
		nodes: repairing
			? [...policy.refine]
			: selected.length
				? selected
				: [...policy.fallback],
		answers,
	};
}

/** One pending question; the answer arrives as a stored event, from any worker. */
export interface PendingQuestion {
	readonly form?: QuestionForm;
	readonly formId: string;
	readonly resolve: (answers: Answers | undefined, emit?: boolean) => void;
	/** Re-check the store now instead of waiting for the next poll tick. */
	readonly wake: () => void;
}

export interface QuestionDesk {
	/**
	 * Ask one question and wait for an answer. Answers are durable: any worker may append them,
	 * and this loop polls the store so a run is never pinned to the process that asked.
	 */
	ask(input: {
		runId: string;
		form: QuestionForm;
		bus: EventBus;
		signal: AbortSignal;
		fallback?:
			| ((form: QuestionForm) => Promise<Answers | undefined>)
			| undefined;
		durable?: boolean;
	}): Promise<Answers | undefined>;
	pending(runId: string): PendingQuestion | undefined;
	/** Resolve the local waiter; used when an answer arrives through this process. */
	resolve(runId: string, answers: Answers | undefined, emit?: boolean): boolean;
	forget(runId: string): void;
}

export function createQuestionDesk(input: {
	store: RunStore;
	timeoutMs?: number;
}): QuestionDesk {
	const pending = new Map<string, PendingQuestion>();
	const timeoutMs = input.timeoutMs ?? QUESTION_TIMEOUT_MS;

	return {
		pending: (runId) => pending.get(runId),
		resolve: (runId, answers, emit = true) => {
			const waiting = pending.get(runId);
			if (waiting === undefined) return false;
			waiting.resolve(answers, emit);
			return true;
		},
		forget: (runId) => {
			pending.delete(runId);
		},
		ask: ({ runId, form, bus, signal, fallback, durable = false }) => {
			if (pending.has(runId)) throw new Error("同一运行只能有一张待回答表单");
			const formId = formIdFor(runId, form);
			const accepted = input.store.answerTo(runId, formId);
			if (accepted !== undefined) return Promise.resolve(accepted);

			return new Promise<Answers | undefined>((resolve, reject) => {
				let settled = false;
				let timer: NodeJS.Timeout | undefined;
				let poll: NodeJS.Timeout | undefined;
				const stop = () => {
					if (timer !== undefined) clearTimeout(timer);
					if (poll !== undefined) clearInterval(poll);
					timer = undefined;
					poll = undefined;
				};
				const complete = (value: Answers | undefined, emit = true) => {
					if (settled) return;
					settled = true;
					stop();
					signal.removeEventListener("abort", aborted);
					pending.delete(runId);
					// The store is the single transcript: an answer that already arrived as an
					// event (another worker) must not be written twice.
					if (value !== undefined && emit)
						bus.emit({ type: "question:answered", formId, answers: value });
					resolve(value);
				};
				const fail = (error: unknown) => {
					if (settled) return;
					settled = true;
					stop();
					signal.removeEventListener("abort", aborted);
					pending.delete(runId);
					reject(error);
				};
				const aborted = () => {
					complete(undefined);
				};
				// Another worker cannot resolve this promise; it writes the answer as an event.
				// Poll it exactly like the cancel flag, and stop as soon as the run is stopped.
				const check = () => {
					const answered = input.store.answerTo(runId, formId);
					if (answered !== undefined) {
						complete(answered, false);
						return;
					}
					// A cancel requested on another worker never touches this controller: fail the
					// question so the workflow aborts instead of continuing as if it were skipped.
					if (input.store.cancelRequested(runId))
						fail(new RunCancelled(undefined, { cause: "运行已取消" }));
				};
				if (!durable)
					timer = setTimeout(() => {
						check();
						if (settled) return;
						bus.emit({
							type: "question:skipped",
							formId,
							reason: "等待回答超时",
						});
						complete(undefined);
					}, timeoutMs);

				pending.set(runId, {
					form,
					formId,
					resolve: complete,
					wake: check,
				});
				poll = setInterval(check, 500);
				poll.unref();
				signal.addEventListener("abort", aborted, { once: true });
				if (signal.aborted) return aborted();
				try {
					bus.emit({
						type: "question:asked",
						formId,
						form: form.id,
						title: form.title,
						questions: form.questions,
					});
				} catch (error) {
					fail(error);
					return;
				}
				if (settled) return;

				// Local embedders and tests answer in-process; still record it as an event.
				if (fallback !== undefined) {
					void fallback(form).then((local) => {
						if (local === undefined) return;
						complete(local);
					}, fail);
				}
			});
		},
	};
}

export interface AnswerRejection {
	readonly code: "INVALID_ANSWER" | "NO_PENDING_QUESTION" | "STALE_QUESTION";
	readonly message: string;
}

/**
 * Validate an answer against the question that is actually current, whether it was asked here,
 * recovered from a journal, or asked by another worker and rebuilt from the store.
 */
export function checkAnswer(input: {
	answers: Answers;
	formId?: string | undefined;
	pending?: PendingQuestion | undefined;
	saved?: QuestionForm | undefined;
	stored?: { formId: string; form: QuestionForm } | undefined;
	runId: string;
}): AnswerRejection | undefined {
	const { answers, pending, saved, stored, runId } = input;
	const form = pending?.form ?? saved ?? stored?.form;
	const expected =
		pending?.formId ??
		(saved === undefined ? stored?.formId : formIdFor(runId, saved));
	if (!expected)
		return {
			code: "NO_PENDING_QUESTION",
			message:
				"当前没有待回答的问题；该问题可能已提交或任务已进入下一步，请刷新查看。",
		};
	if (input.formId !== undefined && input.formId !== expected)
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
	if (
		form?.id.startsWith("design-approval-") &&
		answers.decision?.trim() === "修改方案" &&
		!answers.notes?.trim()
	)
		return {
			code: "INVALID_ANSWER",
			message: "选择修改方案时，请填写补充要求或修改意见。",
		};
	return undefined;
}
