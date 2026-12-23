/** Only bounded, readable tool details reach the trace. */
const TOOL_DETAIL_LIMIT = 12_000;

function stringField(value: unknown, key: string): string | undefined {
	if (typeof value !== "object" || value === null || !(key in value))
		return undefined;
	const field = (value as Record<string, unknown>)[key];
	return typeof field === "string" ? field : undefined;
}

export function contentText(
	content: unknown,
	blockType: string,
	field: string,
): string | undefined {
	if (!Array.isArray(content)) return undefined;
	const parts: string[] = [];
	for (const block of content) {
		if (typeof block !== "object" || block === null) continue;
		if (stringField(block, "type") !== blockType) continue;
		const text = stringField(block, field);
		if (text !== undefined) parts.push(text);
	}
	return parts.length > 0 ? parts.join("") : undefined;
}

function printable(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
}

function clipped(text: string): {
	readonly text: string;
	readonly truncated: boolean;
} {
	return text.length > TOOL_DETAIL_LIMIT
		? { text: text.slice(0, TOOL_DETAIL_LIMIT), truncated: true }
		: { text, truncated: false };
}

export function formatToolInput(args: unknown): {
	readonly input: string;
	readonly inputTruncated?: boolean;
} {
	const detail = clipped(printable(args) ?? "{}");
	return {
		input: detail.text,
		...(detail.truncated ? { inputTruncated: true } : {}),
	};
}

export function formatToolResult(result: unknown): {
	readonly output: string;
	readonly outputTruncated?: boolean;
} {
	let readable: unknown = result;
	if (typeof result === "object" && result !== null) {
		const content = (result as { content?: unknown }).content;
		if (Array.isArray(content)) {
			const parts: string[] = [];
			for (const item of content) {
				if (typeof item !== "object" || item === null) {
					parts.push(String(item));
					continue;
				}
				const type = stringField(item, "type");
				if (type === "text") {
					const text = stringField(item, "text");
					if (text !== undefined) parts.push(text);
				} else if (type === "image") parts.push("[image]");
				else {
					const text = printable(item);
					if (text !== undefined) parts.push(text);
				}
			}
			if (parts.length > 0) readable = parts.join("\n");
		}
	}
	const detail = clipped(printable(readable) ?? "");
	return {
		output: detail.text,
		...(detail.truncated ? { outputTruncated: true } : {}),
	};
}

/**
 * Best-effort one-line summary of what a tool call addressed: the input carries the path, the
 * command or the URL, which is what makes a recorded tool call readable later.
 */
export function describeToolTarget(input: unknown): string | undefined {
	const record =
		input !== null && typeof input === "object"
			? (input as Record<string, unknown>)
			: undefined;
	const details =
		record?.details !== null && typeof record?.details === "object"
			? (record.details as Record<string, unknown>)
			: record;
	const target =
		details?.path ??
		details?.file ??
		(Array.isArray(details?.paths)
			? details.paths.filter((path) => typeof path === "string").join(", ")
			: undefined) ??
		details?.command ??
		details?.url ??
		undefined;

	if (typeof target !== "string" || target.length === 0) return undefined;
	const line = target.split("\n")[0]?.trim() ?? "";
	if (
		line.length > 160 &&
		(details?.path === target || details?.file === target)
	)
		return `…${line.slice(-159)}`;
	return (details?.command === target ? commandHead(line) : line).slice(0, 160);
}

/**
 * A shell command's leading `NAME=value` words are plumbing the agent sets up; the action is what
 * follows them. Showing the assignment made every bash chip an unreadable absolute path.
 */
function commandHead(line: string): string {
	const stripped = line.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/u, "");
	return stripped.length > 0 ? stripped : line;
}
