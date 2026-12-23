/**
 * Reciprocal Rank Fusion for hybrid keyword + vector retrieval.
 *
 * Ranks are 0-based positions in each list. A result that appears in both lists receives both
 * contributions; `keyOf` defines identity so the same entry returned by two queries merges.
 */
export function rrfMerge<T>(
	rankings: readonly (readonly T[])[],
	keyOf: (item: T) => string,
	limit: number,
	k = 60,
): T[] {
	if (!Number.isFinite(limit) || limit <= 0) return [];
	const scored = new Map<
		string,
		{ readonly item: T; score: number; readonly first: number }
	>();
	let first = 0;
	for (const ranking of rankings) {
		for (const [rank, item] of ranking.entries()) {
			const key = keyOf(item);
			const current = scored.get(key);
			const contribution = 1 / (k + rank + 1);
			if (current) current.score += contribution;
			else scored.set(key, { item, score: contribution, first });
			first += 1;
		}
	}
	return [...scored.values()]
		.sort((a, b) => b.score - a.score || a.first - b.first)
		.slice(0, Math.floor(limit))
		.map(({ item }) => item);
}
