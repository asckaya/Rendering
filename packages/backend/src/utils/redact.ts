/**
 * Error message redaction.
 *
 * When a remote echoes a token or a baseUrl carries `?token=`, the raw text would reach disk,
 * sqlite and SSE at once; one funnel function is used by all three.
 */
const PATTERNS: readonly [RegExp, string][] = [
	[/(Bearer)\s+\S+/giu, "$1 ***"],
	[/(Token)\s+\S+/giu, "$1 ***"],
	[/((?:token|key|secret|password)=)[^&\s]+/giu, "$1***"],
	[/(x-figma-token['":\s]+)\S+/giu, "$1***"],
];

export function redact(text: string): string {
	let result = text;
	for (const [pattern, replacement] of PATTERNS) {
		result = result.replace(pattern, replacement);
	}
	return result;
}
