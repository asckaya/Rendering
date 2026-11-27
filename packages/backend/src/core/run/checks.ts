/** One explainable check finding. `evidence` is the why; without it a check is just an opinion. */
export type Level = "pass" | "warn" | "fail";

export interface Finding {
	readonly check: string;
	readonly level: Level;
	readonly message: string;
	readonly evidence?: string;
	/** Which expert should fix this finding (expert id). */
	readonly owner?: string;
	/** Missing evidence/ownership needs a person, not an automatic code rewrite. */
	readonly requiresHuman?: boolean;
}

export interface Check<S> {
	readonly id: string;
	readonly title: string;
	run(state: S): Promise<readonly Finding[]> | readonly Finding[];
}

/**
 * Merge a fresh verdict set into the findings already collected. A check that just ran replaces its
 * own earlier verdicts; findings from another source (a reviewer's must-fix list, a critique panel)
 * stand until that source speaks again. `replaced` holds the check *titles*, which is what a finding
 * records — not the ids used to switch checks on and off.
 */
export function mergeFindings(
	existing: readonly Finding[],
	fresh: readonly Finding[],
	replaced: Iterable<string>,
): readonly Finding[] {
	const ids = new Set(replaced);
	return [...existing.filter((finding) => !ids.has(finding.check)), ...fresh];
}

export function check<S>(
	id: string,
	title: string,
	run: Check<S>["run"],
): Check<S> {
	return { id, title, run };
}

export async function runChecks<S>(
	checks: readonly Check<S>[],
	state: S,
): Promise<readonly Finding[]> {
	const results = await Promise.all(
		checks.map(async (item) => item.run(state)),
	);
	return results.flat();
}
