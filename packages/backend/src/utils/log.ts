import { redact } from "./redact.ts";

type LogLevel = "debug" | "info" | "warn" | "error";

const ORDER: Record<LogLevel, number> = {
	debug: 10,
	info: 20,
	warn: 30,
	error: 40,
};

/**
 * One line per event, to stderr.
 *
 * A headless server has no window to show progress in, so the log is the operational record: run
 * lifecycle, stage boundaries, recovered failures. Levels come from `RENDERING_LOG`; secrets are
 * redacted before they reach the line, never after.
 */
export interface Logger {
	readonly scope: string;
	debug(message: string, fields?: Record<string, unknown>): void;
	info(message: string, fields?: Record<string, unknown>): void;
	warn(message: string, fields?: Record<string, unknown>): void;
	error(message: string, fields?: Record<string, unknown>): void;
	child(scope: string): Logger;
}

function threshold(): number {
	const raw = process.env.RENDERING_LOG?.toLowerCase();
	const level = (raw ?? "info") as LogLevel;
	return ORDER[level] ?? ORDER.info;
}

export function createLogger(scope: string): Logger {
	return {
		scope,
		child: (child) => createLogger(`${scope}:${child}`),
		debug: (message, fields) => write("debug", scope, message, fields),
		info: (message, fields) => write("info", scope, message, fields),
		warn: (message, fields) => write("warn", scope, message, fields),
		error: (message, fields) => write("error", scope, message, fields),
	};
}

function write(
	level: LogLevel,
	scope: string,
	message: string,
	fields: Record<string, unknown> | undefined,
): void {
	if (ORDER[level] < threshold()) return;
	const stamp = new Date().toISOString();
	const tail =
		fields === undefined || Object.keys(fields).length === 0
			? ""
			: ` ${redact(JSON.stringify(fields))}`;
	process.stderr.write(
		`${stamp} ${level.toUpperCase()} ${scope} ${redact(message)}${tail}\n`,
	);
}
