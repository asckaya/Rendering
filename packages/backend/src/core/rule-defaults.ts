import type { RuleLayer } from "./rule-resolver.ts";

/**
 * Default rule set: brand → project → strategy.
 *
 * Higher numbers win; keys inside `forbid` are removed during resolution and
 * kept in `rules.forbidden` so validation can explain them. */
export const DEFAULT_RULES: readonly RuleLayer[] = [
	{
		id: "brand",
		priority: 10,
		values: {
			theme: "brand",
			breakpoints: "1440, 768, 375",
			"color-source": "token",
		},
	},
	{ id: "project", priority: 20, values: { theme: "brand-travel" } },
	{
		id: "policy",
		priority: 100,
		values: { "raw-hex": false },
		forbid: ["raw-hex"],
	},
];
