/**
 * Layered rule resolution.
 *
 * The five levels come from practice: base → project → overlay → prohibition.
 * Later layers override earlier ones; prohibitions veto outright and keep their list so validation can explain it.
 */
export interface RuleLayer {
	readonly id: string;
	/** Higher wins. Equal values: the later layer in the input order wins. */
	readonly priority: number;
	readonly values: Readonly<Record<string, unknown>>;
	readonly forbid?: readonly string[];
}

export interface ResolvedRules {
	readonly values: Readonly<Record<string, unknown>>;
	/** Where each key finally came from, to answer "why is this rule like this". */
	readonly provenance: Readonly<Record<string, string>>;
	readonly forbidden: readonly string[];
}

export function resolveRules(layers: readonly RuleLayer[]): ResolvedRules {
	const ordered = [...layers].sort((a, b) => a.priority - b.priority);
	const values: Record<string, unknown> = {};
	const provenance: Record<string, string> = {};
	const forbidden = new Set<string>();

	for (const layer of ordered) {
		for (const [key, value] of Object.entries(layer.values)) {
			values[key] = value;
			provenance[key] = layer.id;
		}
		for (const key of layer.forbid ?? []) forbidden.add(key);
	}

	for (const key of forbidden) {
		delete values[key];
		delete provenance[key];
	}

	return { values, provenance, forbidden: [...forbidden].sort() };
}

/** Read a string rule, falling back when it is missing or of the wrong type. */
export function stringRule(
	rules: ResolvedRules,
	key: string,
	fallback: string,
): string {
	const value = rules.values[key];
	return typeof value === "string" ? value : fallback;
}
