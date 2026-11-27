/**
 * Error classification.
 *
 * Cancellation versus failure used to be decided by string matching, guessed separately in
 * refine, salvage and the CLI — so a cancellation could be salvaged as a failure, or a config
 * error retried as a runtime error. Each case gets a type here and the test becomes an instanceof.
 */

/** Base class for known errors: stable code for reporting and client branching. */
export class RenderingError extends Error {
	readonly code: string;

	constructor(message: string, code: string, options?: { cause?: unknown }) {
		super(message, options);
		this.name = new.target.name;
		this.code = code;
	}
}

/** Configuration is wrong: found at startup, unrecoverable, and the message names the field. */
export class ConfigError extends RenderingError {
	readonly field: string;

	constructor(field: string, message: string, options?: { cause?: unknown }) {
		super(`${field}：${message}`, "CONFIG_INVALID", options);
		this.field = field;
	}
}

/** External service failure (Figma / Penpot / model gateway): names the provider and HTTP status. */
export class ExternalServiceError extends RenderingError {
	readonly provider: string;
	readonly status: number | undefined;

	constructor(
		provider: string,
		message: string,
		details: { status?: number; cause?: unknown } = {},
	) {
		super(`${provider}：${message}`, "EXTERNAL_SERVICE", {
			cause: details.cause,
		});
		this.provider = provider;
		this.status = details.status;
	}
	/** Only explicit transient HTTP failures qualify for configured retries. */
	get retryable(): boolean {
		return (
			this.status === 408 ||
			this.status === 429 ||
			(this.status !== undefined && this.status >= 500)
		);
	}
}

/** The model stopped mid-answer because its output budget ran out: no text, no tool calls. */
export class OutputBudgetError extends ExternalServiceError {
	constructor(message: string) {
		super("模型网关", message);
	}
}

/** User cancellation: not a failure, no salvage, never recorded as failed. */
export class RunCancelled extends RenderingError {
	readonly step: string | undefined;

	constructor(step?: string, options?: { cause?: unknown }) {
		super(
			step === undefined ? "运行已取消" : `运行已取消（停在步骤 ${step}）`,
			"CANCELLED",
			options,
		);
		this.step = step;
	}
}

/** Run timeout: not a user cancellation, artifacts are salvaged and the state is failed. */
export class RunTimedOut extends RenderingError {
	readonly step: string | undefined;
	readonly budgetMs: number | undefined;

	constructor(step?: string, budgetMs?: number, options?: { cause?: unknown }) {
		const minutes =
			budgetMs === undefined ? undefined : Math.round(budgetMs / 60_000);
		super(
			step === undefined
				? "运行超时"
				: `运行超时（${minutes === undefined ? "预算用尽" : `${minutes} 分钟`}），停在步骤 ${step}`,
			"TIMEOUT",
			options,
		);
		this.step = step;
		this.budgetMs = budgetMs;
	}
}

/** Working-directory problem: permissions, disk, corrupt files. */
export class WorkspaceError extends RenderingError {
	readonly path: string;

	constructor(path: string, message: string, options?: { cause?: unknown }) {
		super(`工作目录 ${path}：${message}`, "WORKSPACE", options);
		this.path = path;
	}
}

/** Whether the signal came from a timeout or an external cancel: the handling differs entirely. */
export function isTimeout(reason: unknown): boolean {
	if (reason instanceof RunTimedOut) return true;
	if (reason instanceof DOMException) return reason.name === "TimeoutError";
	if (reason instanceof Error) return reason.name === "TimeoutError";
	return false;
}

/** Cancellation arrives in many shapes (DOMException, AbortError, the signal), so decide once. */
export function isCancelled(error: unknown): boolean {
	if (error instanceof RunCancelled) return true;
	if (error instanceof DOMException) {
		return error.name === "AbortError" || error.name === "TimeoutError";
	}
	if (error instanceof Error) {
		return (
			error.name === "AbortError" ||
			/operation was aborted|已取消/u.test(error.message)
		);
	}
	return false;
}

/** Turn any thrown value into readable text and keep the code for log search. */
export function describeError(error: unknown): string {
	if (error instanceof RenderingError)
		return `[${error.code}] ${error.message}`;
	if (error instanceof Error) return error.message;
	return String(error);
}
