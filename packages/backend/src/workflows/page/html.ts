/**
 * Page document detection and the fallback envelope.
 *
 * "What counts as a complete document" is a page-workflow judgement, not a generic utility,
 * which is why it lives here rather than in core/.
 */
export function isCompleteDocument(html: string): boolean {
	return (
		/<html[\s>]/iu.test(html) &&
		/<\/html>/iu.test(html) &&
		/<body[\s>]/iu.test(html)
	);
}

export function envelope(body: string, css: string): string {
	return [
		"<!DOCTYPE html>",
		'<html lang="zh-CN">',
		"<head>",
		'<meta charset="utf-8">',
		'<meta name="viewport" content="width=device-width, initial-scale=1">',
		'<meta name="color-scheme" content="light dark">',
		"<title>页面</title>",
		`<style>\n${css}\n</style>`,
		"</head>",
		"<body>",
		body,
		"</body>",
		"</html>",
	].join("\n");
}

/** Conflict record: requirement #26 asks how each conflict was resolved. */
