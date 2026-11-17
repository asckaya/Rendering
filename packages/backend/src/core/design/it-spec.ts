import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/**
 * IT interface standard, as a check pack.
 *
 * A rule carries its own provenance and severity. Rules the brand manual confirms can fail a
 * delivery; rules still waiting for the customer's IT standard are capped at `warn`, so an
 * unconfirmed threshold never blocks a run and never pretends to be authoritative.
 */
export type ItRuleKind =
	| "type-ramp"
	| "radius-set"
	| "no-gradient"
	| "no-backdrop-filter"
	| "axe";

export type ItLevel = "warn" | "fail";

interface ItProvenance {
	/** Where the rule comes from, in words a reviewer can check. */
	readonly basis: string;
	/** `provisional` caps the rule at warn until the customer confirms the value. */
	readonly status: "confirmed" | "provisional";
}

export interface ItRule {
	readonly id: string;
	readonly title: string;
	readonly kind: ItRuleKind;
	readonly level: ItLevel;
	readonly provenance: ItProvenance;
	/** `axe` only: WCAG tags to run. */
	readonly tags?: readonly string[];
	/** `type-ramp` / `radius-set`: extra slack before a value counts as off-ramp. */
	readonly tolerancePx?: number;
	/** `type-ramp` only: how many distinct sizes a page may use above the ramp's five steps. */
	readonly extraSteps?: number;
}

export interface ItSpec {
	readonly id: string;
	readonly title: string;
	readonly version: 1;
	readonly source: string;
	readonly rules: readonly ItRule[];
}

const ruleSchema = z
	.object({
		id: z
			.string()
			.min(1)
			.max(40)
			.regex(
				/^[a-z0-9]+(?:-[a-z0-9]+)*$/u,
				"规则 id 只能是小写字母、数字与连字符",
			),
		title: z.string().min(1).max(60),
		kind: z.enum([
			"type-ramp",
			"radius-set",
			"no-gradient",
			"no-backdrop-filter",
			"axe",
		]),
		level: z.enum(["warn", "fail"]).default("warn"),
		provenance: z
			.object({
				basis: z.string().min(1).max(200),
				status: z.enum(["confirmed", "provisional"]),
			})
			.strict(),
		tags: z.array(z.string().min(1)).optional(),
		tolerancePx: z.number().min(0).max(8).optional(),
		extraSteps: z.number().int().min(0).max(12).optional(),
	})
	.strict();

const fileSchema = z
	.object({
		id: z
			.string()
			.min(1)
			.max(40)
			.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
		title: z.string().min(1).max(80),
		version: z.literal(1),
		source: z.string().min(1).max(400),
		rules: z.array(ruleSchema).default([]),
	})
	.strict();

/**
 * Load the pack from `config/standards/<id>.json`.
 *
 * Missing means "no IT checks configured", which is honest and visible in the report; a broken
 * file fails the run, because silently skipping a standard is the failure mode this avoids.
 */
export async function loadItSpec(
	dir: string,
	id = "eastern-it",
): Promise<ItSpec | undefined> {
	const path = join(dir, `${id}.json`);
	let raw: string;
	try {
		raw = await readFile(path, "utf8");
	} catch (error) {
		if (isMissingPath(error)) return undefined;
		throw error;
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch (error) {
		throw new Error(
			`规范包不是合法 JSON：${path} —— ${error instanceof Error ? error.message : String(error)}`,
		);
	}

	const checked = fileSchema.safeParse(parsed);
	if (!checked.success) {
		const detail = checked.error.issues
			.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
			.join("; ");
		throw new Error(`规范包无效：${path} —— ${detail}`);
	}

	return {
		id: checked.data.id,
		title: checked.data.title,
		version: checked.data.version,
		source: checked.data.source,
		rules: checked.data.rules.map(toRule),
	};
}

function toRule(rule: z.output<typeof ruleSchema>): ItRule {
	return {
		id: rule.id,
		title: rule.title,
		kind: rule.kind,
		level: rule.level,
		provenance: rule.provenance,
		...(rule.tags === undefined ? {} : { tags: rule.tags }),
		...(rule.tolerancePx === undefined
			? {}
			: { tolerancePx: rule.tolerancePx }),
		...(rule.extraSteps === undefined ? {} : { extraSteps: rule.extraSteps }),
	};
}

/**
 * Severity a rule may actually use.
 *
 * Provisional rules are capped at warn: the customer has not confirmed the number yet, so the
 * checker may report it but must not fail a delivery on it.
 */
export function effectiveLevel(rule: ItRule): ItLevel {
	return rule.provenance.status === "provisional" ? "warn" : rule.level;
}

/** Evidence suffix so every IT finding says what it is standing on. */
export function basisOf(rule: ItRule): string {
	return rule.provenance.status === "provisional"
		? `${rule.provenance.basis}（待甲方确认）`
		: rule.provenance.basis;
}

export function rulesOfKind(
	spec: ItSpec | undefined,
	kind: ItRuleKind,
): readonly ItRule[] {
	return spec?.rules.filter((rule) => rule.kind === kind) ?? [];
}

function isMissingPath(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}
