/** One explainable check finding. `evidence` is the why; without it a check is just an opinion. */
export type Level = "pass" | "warn" | "fail";

export interface Finding {
	readonly check: string;
	readonly level: Level;
	readonly message: string;
	readonly evidence?: string;
	/** Which expert should fix this finding (expert id). */
	readonly owner?: string;
}

export interface Check<S> {
	readonly id: string;
	readonly title: string;
	run(state: S): Promise<readonly Finding[]> | readonly Finding[];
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
