/**
 * Design tokens: machine-readable colour, type, radius and spacing.
 * Rules can only be checked when they are expressed as tokens instead of scattered literals.
 */
export interface Tokens {
	readonly color: Readonly<Record<string, string>>;
	readonly font: Readonly<Record<string, string>>;
	readonly radius: Readonly<Record<string, string>>;
	readonly space: Readonly<Record<string, string>>;
}

const BASE_FONT = {
	sans: '"Noto Sans SC Variable", "Noto Sans SC", Arial, "Microsoft YaHei", sans-serif',
	display:
		'"Noto Sans SC Variable", "Noto Sans SC", Arial, "Microsoft YaHei", sans-serif',
	body: '"Noto Sans SC Variable", "Noto Sans SC", Arial, "Microsoft YaHei", sans-serif',
	mono: '"Roboto Mono Variable", "Roboto Mono", Consolas, "Liberation Mono", monospace',
} as const;

const BASE_RADIUS = { sm: "4px", md: "8px", lg: "16px" } as const;
const BASE_SPACE = {
	xs: "4px",
	sm: "8px",
	md: "16px",
	lg: "32px",
	xl: "64px",
} as const;

const baseTokens: Tokens = {
	color: {
		"brand-primary": "#0b318f",
		"brand-accent": "#e60012",
		"brand-warn": "#fff100",
		"brand-muted": "#b5b5b6",
		surface: "#ffffff",
		"surface-muted": "#f4f6fa",
		ink: "#15171b",
		"ink-muted": "#5a6472",
	},
	font: { ...BASE_FONT, "scale-base": "16px" },
	radius: BASE_RADIUS,
	space: BASE_SPACE,
};

export interface ThemeDefinition {
	readonly id: string;
	readonly name: string;
	readonly tokens: Tokens;
}

/** A theme as catalogs present it: the id the tasks use and the label the panels render. */
export interface ThemeInfo {
	readonly id: string;
	readonly title: string;
}

export const themeInfo = ({ id, name }: ThemeDefinition): ThemeInfo => ({
	id,
	title: name,
});

/** Six default themes, matching the blue / violet / slate / red / orange / dark families in the request. */
export const THEMES: readonly ThemeDefinition[] = [
	{
		id: "brand-blue",
		name: "蓝色系",
		tokens: baseTokens,
	},
	{
		id: "violet",
		name: "紫色系",
		tokens: {
			...baseTokens,
			color: {
				...baseTokens.color,
				"brand-primary": "#5b3fa8",
				"brand-accent": "#c2410c",
				"surface-muted": "#f5f2fb",
			},
		},
	},
	{
		id: "slate",
		name: "灰蓝系",
		tokens: {
			...baseTokens,
			color: {
				...baseTokens.color,
				"brand-primary": "#40566e",
				"brand-accent": "#9a5b2e",
				"surface-muted": "#f2f5f7",
			},
		},
	},
	{
		id: "crimson",
		name: "红色系",
		tokens: {
			...baseTokens,
			color: {
				...baseTokens.color,
				"brand-primary": "#a4121a",
				"brand-accent": "#0b318f",
				"surface-muted": "#fbf3f3",
			},
		},
	},
	{
		id: "amber",
		name: "橙色系",
		tokens: {
			...baseTokens,
			color: {
				...baseTokens.color,
				"brand-primary": "#b45309",
				"brand-accent": "#0b318f",
				"surface-muted": "#fdf6ed",
			},
		},
	},
	{
		id: "midnight",
		name: "深色系",
		tokens: {
			...baseTokens,
			color: {
				...baseTokens.color,
				"brand-primary": "#7aa7dc",
				"brand-accent": "#ff6b5e",
				surface: "#16181c",
				"surface-muted": "#1d2025",
				ink: "#e6e8ea",
				"ink-muted": "#a8b0ba",
			},
		},
	},
];

export function resolveTheme(id: string): ThemeDefinition {
	return (
		THEMES.find((theme) => theme.id === id) ??
		THEMES[0] ?? { id: "brand-blue", name: "蓝色系", tokens: baseTokens }
	);
}

/** Three tiers exist by contract; their multipliers and ramp live in `type-scale.ts`. */
export type FontScale = "sm" | "md" | "lg";

/** Render a CSS variable block for embedding in delivered HTML. */
export function toCssVariables(tokens: Tokens): string {
	const block = (
		prefix: string,
		values: Readonly<Record<string, string>>,
	): string[] =>
		Object.entries(values).map(
			([key, value]) => `  --${prefix}-${key}: ${value};`,
		);

	return [
		":root {",
		...block("color", tokens.color),
		...block("font", tokens.font),
		...block("radius", tokens.radius),
		...block("space", tokens.space),
		"}",
	].join("\n");
}
