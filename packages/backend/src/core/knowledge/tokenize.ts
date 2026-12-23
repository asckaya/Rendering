/**
 * Lexical tokens for PostgreSQL full-text search.
 *
 * PostgreSQL's `simple` text search configuration treats a whole CJK run as one token, which
 * makes Chinese keyword search miss substrings. Content and queries therefore pass through this
 * shared tokenizer: ASCII words stay whole, while CJK runs become overlapping bigrams
 * (`字号` → `字号`, `异常列表` → `异常 常列 列表`). Both sides must use the same function.
 */
export function knowledgeTokens(text: string): readonly string[] {
	const normalized = text.normalize("NFKC").toLowerCase();
	const tokens = new Set<string>();
	for (const word of normalized.match(/[a-z0-9]+/gu) ?? []) tokens.add(word);
	for (const run of normalized.match(/\p{Script=Han}+/gu) ?? []) {
		const chars = [...run];
		if (chars.length === 1) {
			tokens.add(chars[0] ?? run);
			continue;
		}
		for (let index = 0; index < chars.length - 1; index += 1) {
			const bigram = `${chars[index] ?? ""}${chars[index + 1] ?? ""}`;
			if (bigram.length === 2) tokens.add(bigram);
		}
	}
	return [...tokens];
}

/** A query needs full-text matching; a single CJK character falls back to substring matching in the service. */
export function knowledgeQueryTokens(query: string): readonly string[] {
	return knowledgeTokens(query);
}
