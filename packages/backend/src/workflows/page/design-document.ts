export function isUsableDocument(text: string): boolean {
	const lines = text.trim().split("\n");
	return lines.length >= 2 && /^#{1,4}\s+\S/mu.test(text);
}
