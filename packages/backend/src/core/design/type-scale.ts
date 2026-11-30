import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { FontScale, Tokens } from "./design-tokens.ts";

/**
 * Type tiers.
 *
 * A tier is one multiplier over a ratio-based ramp, not a table of absolute sizes: the page is
 * written once in relative units and a project switches tiers without rewriting CSS. Sizes stay in
 * `rem`, so the browser's own text scaling (OS font size, 200% zoom) keeps working — a tier that
 * pins `14px/16px/18px` would break both.
 *
 * Two optional files narrow the defaults, per project and per design system:
 *   config/design-systems/<id>/font-scales.json   brand ramp and tier multipliers
 *   <project>/font-tiers.json                     this project's own tiers, overriding the above
 */
export interface TypeTier {
	readonly id: FontScale;
	readonly title: string;
	/** Multiplier applied to the root size: 1 means the ramp's base step equals 1rem. */
	readonly multiplier: number;
	/** Step ratio shared by every tier in one ramp. */
	readonly ratio: number;
}

interface TypeStep {
	readonly size: string;
	readonly lineHeight: number;
}

export type TypeRamp = Readonly<Record<TypeStepName, TypeStep>>;
export type TypeStepName = "caption" | "body" | "body-lg" | "title" | "display";

const STEP_ORDER: readonly TypeStepName[] = [
	"caption",
	"body",
	"body-lg",
	"title",
	"display",
];

const LINE_HEIGHT: Readonly<Record<TypeStepName, number>> = {
	caption: 1.6,
	body: 1.6,
	"body-lg": 1.6,
	title: 1.35,
	display: 1.2,
};

/** Ramp exponent per step: caption divides once, display multiplies three times. */
const EXPONENT: Readonly<Record<TypeStepName, number>> = {
	caption: -1,
	body: 0,
	"body-lg": 1,
	title: 2,
	display: 3,
};

const DEFAULT_RATIO = 1.25;

export const DEFAULT_TIERS: Readonly<Record<FontScale, TypeTier>> = {
	sm: { id: "sm", title: "紧凑", multiplier: 0.875, ratio: DEFAULT_RATIO },
	md: { id: "md", title: "标准", multiplier: 1, ratio: DEFAULT_RATIO },
	lg: { id: "lg", title: "大字", multiplier: 1.125, ratio: DEFAULT_RATIO },
};

const tierSchema = z
	.object({
		title: z.string().min(1).max(20).optional(),
		multiplier: z.number().min(0.5).max(2),
	})
	.strict();

const tiersSchema = z
	.object({
		sm: tierSchema.optional(),
		md: tierSchema.optional(),
		lg: tierSchema.optional(),
	})
	.strict();

const fileSchema = z
	.object({
		version: z.literal(1),
		ratio: z.number().min(1.05).max(1.6).optional(),
		tiers: tiersSchema.default({}),
	})
	.strict();

export interface TypeTierSet {
	readonly tiers: Readonly<Record<FontScale, TypeTier>>;
	/** Files actually applied, in order, for the report and the ledger. */
	readonly sources: readonly string[];
}

/** Keep compact-tier captions readable; root-relative units still grow with browser text zoom. */
function factorOf(multiplier: number, ratio: number, exponent: number): number {
	return Math.max(exponent < 0 ? 0.75 : 0, multiplier * ratio ** exponent);
}

/** `calc()` keeps the size relative: no absolute px survives a browser text-size change. */
function sizeOf(multiplier: number, ratio: number, exponent: number): string {
	const factor = factorOf(multiplier, ratio, exponent);
	const rounded = Math.round(factor * 1000) / 1000;
	return rounded === 1 ? "1rem" : `calc(1rem * ${rounded})`;
}

export function buildRamp(tier: TypeTier): TypeRamp {
	const ramp = {} as Record<TypeStepName, TypeStep>;
	for (const name of STEP_ORDER) {
		ramp[name] = {
			size: sizeOf(tier.multiplier, tier.ratio, EXPONENT[name]),
			lineHeight: LINE_HEIGHT[name],
		};
	}
	return ramp;
}

/**
 * Resolved pixel steps for a 16px root, used by checks to tell "comes from the tier" apart from
 * "invented a size". Rounding matches how browsers report computed font sizes.
 */
export function rampPixels(
	tier: TypeTier,
	rootPx = 16,
): Readonly<Record<TypeStepName, number>> {
	const pixels = {} as Record<TypeStepName, number>;
	for (const name of STEP_ORDER) {
		const factor = factorOf(tier.multiplier, tier.ratio, EXPONENT[name]);
		pixels[name] = Math.round(factor * rootPx * 100) / 100;
	}
	return pixels;
}

/** Font tokens handed to the delivered page: one ramp, both sizes and line heights. */
export function typeTokens(tier: TypeTier): Record<string, string> {
	const ramp = buildRamp(tier);
	const tokens: Record<string, string> = {
		scale: String(tier.multiplier),
	};
	for (const name of STEP_ORDER) {
		const step = ramp[name];
		tokens[`${name}-size`] = step.size;
		tokens[`${name}-line`] = String(step.lineHeight);
	}
	return tokens;
}

/** Apply one tier to a token set. The previous ramp is replaced, never merged with itself. */
export function scaleFonts(tokens: Tokens, tier: TypeTier): Tokens {
	const base = Object.fromEntries(
		Object.entries(tokens.font).filter(
			([key]) =>
				!/^(?:caption|body|body-lg|title|display)-(?:size|line)$/u.test(key) &&
				key !== "scale",
		),
	);
	return { ...tokens, font: { ...base, ...typeTokens(tier) } };
}

export interface TypeTierInput {
	/** Directory holding `design-systems/`; omitted when the caller has no opinion. */
	readonly designSystemRoot?: string | undefined;
	readonly designSystem?: string | undefined;
	/** Project working directory; `font-tiers.json` inside it wins over the design system. */
	readonly workspace?: string | undefined;
}

async function readTierFile(
	path: string,
): Promise<z.output<typeof fileSchema>> {
	let raw: string;
	try {
		raw = await readFile(path, "utf8");
	} catch (error) {
		if (isMissingPath(error)) return { version: 1, tiers: {} };
		throw error;
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new Error(
			`字体档位不是合法 JSON：${path} —— ${error instanceof Error ? error.message : String(error)}`,
		);
	}

	const checked = fileSchema.safeParse(parsed);
	if (!checked.success) {
		const detail = checked.error.issues
			.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
			.join("; ");
		throw new Error(`字体档位无效：${path} —— ${detail}`);
	}
	return checked.data;
}

/**
 * Resolve the three tiers for this run.
 *
 * Precedence is per tier: project file → design-system file → built-in defaults.
 * Only files that exist are named in `sources`, so a reader can tell a default from a decision.
 */
export async function loadTypeTiers(
	input: TypeTierInput,
): Promise<TypeTierSet> {
	const sources: string[] = [];
	let ratio = DEFAULT_RATIO;
	const tiers: Record<FontScale, TypeTier> = { ...DEFAULT_TIERS };

	const designSystemFile =
		input.designSystemRoot !== undefined &&
		input.designSystem !== undefined &&
		input.designSystem.length > 0
			? join(input.designSystemRoot, input.designSystem, "font-scales.json")
			: undefined;

	const layers = [
		...(designSystemFile === undefined ? [] : [designSystemFile]),
		...(input.workspace === undefined
			? []
			: [join(input.workspace, "font-tiers.json")]),
	];

	for (const path of layers) {
		const file = await readTierFile(path);
		if (file.version !== 1) continue;
		if (file.ratio !== undefined) ratio = file.ratio;
		let applied = false;
		for (const id of ["sm", "md", "lg"] as const) {
			const tier = file.tiers[id];
			if (tier === undefined) continue;
			tiers[id] = {
				id,
				title: tier.title ?? tiers[id].title,
				multiplier: tier.multiplier,
				ratio,
			};
			applied = true;
		}
		// A ratio on its own still changes every tier, so the file counts as applied.
		if (applied || file.ratio !== undefined) sources.push(path);
	}

	// A ratio change applies to tiers that kept their default multiplier.
	const resolved = Object.fromEntries(
		(["sm", "md", "lg"] as const).map((id) => [id, { ...tiers[id], ratio }]),
	) as Record<FontScale, TypeTier>;

	return { tiers: resolved, sources };
}

function isMissingPath(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}
