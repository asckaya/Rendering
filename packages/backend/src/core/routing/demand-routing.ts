import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

/**
 * Demand routing.
 *
 * The standards live in `config/policies/demand-routing.yaml`, not in this file: which requests a
 * human must handle, which department owns them and who is called are customer decisions. The code
 * only evaluates facts against those conditions, so changing the policy never means changing the
 * backend.
 */
export interface DemandFacts {
	readonly input: string;
	/** Task kind reported by the router: page / prototype / review / research. */
	readonly kind: string;
	readonly project: string;
	readonly target: string;
}

const jiraAuth = z.discriminatedUnion("type", [
	z
		.object({
			type: z.literal("basic"),
			/** Jira Cloud: the account email. */
			email: z.string().min(1),
			tokenEnv: z.string().min(1),
		})
		.strict(),
	z
		.object({
			type: z.literal("basic"),
			/** Jira Data Center: the local username. */
			username: z.string().min(1),
			passwordEnv: z.string().min(1),
		})
		.strict(),
	z
		.object({
			type: z.literal("bearer"),
			/** Personal access token, Cloud or Data Center. */
			tokenEnv: z.string().min(1),
		})
		.strict(),
]);

const jiraSchema = z
	.object({
		host: z.string().url(),
		deployment: z.enum(["cloud", "server"]).default("server"),
		projectKey: z.string().min(1),
		issueType: z.string().min(1).default("任务"),
		labels: z.array(z.string().min(1)).default([]),
		auth: jiraAuth,
	})
	.strict();

const mucSchema = z
	.object({
		webhookUrl: z.string().url(),
		/** Header token is read from this environment variable at send time. */
		tokenEnv: z.string().min(1).optional(),
	})
	.strict();

const emailSchema = z
	.object({
		from: z.string().min(1),
		to: z.array(z.string().min(1)).min(1),
	})
	.strict();

const integrationsSchema = z
	.object({
		jira: jiraSchema.optional(),
		muc: mucSchema.optional(),
		email: emailSchema.optional(),
	})
	.strict();

const conditionSchema = z
	.object({
		/** Any one of these appears in the request. */
		any: z.array(z.string().min(1)).optional(),
		/** All of these appear in the request. */
		all: z.array(z.string().min(1)).optional(),
		/** Task kinds this rule applies to; empty means every kind. */
		kinds: z.array(z.string().min(1)).optional(),
	})
	.strict();

const ruleSchema = z
	.object({
		id: z
			.string()
			.min(1)
			.max(40)
			.regex(
				/^[a-z0-9]+(?:-[a-z0-9]+)*$/u,
				"分流规则 id 只能是小写字母、数字与连字符",
			),
		title: z.string().min(1).max(60),
		department: z.string().min(1).max(80),
		assignee: z.string().min(1).max(80),
		why: z.string().min(1).max(200),
		slaHours: z.number().positive().max(240).optional(),
		when: conditionSchema,
	})
	.strict();

const policySchema = z
	.object({
		version: z.literal(1),
		/** Who decided these thresholds; shown with every routing result. */
		source: z.string().min(1).max(300),
		default: z.enum(["auto", "manual"]).default("auto"),
		integrations: integrationsSchema.default({}),
		rules: z.array(ruleSchema).default([]),
	})
	.strict();

export type RoutingPolicy = z.output<typeof policySchema>;
type RoutingRule = z.output<typeof ruleSchema>;
export type RoutingIntegrations = z.output<typeof integrationsSchema>;

export interface DemandRoute {
	readonly route: "auto" | "manual";
	/** One line for the ledger: what matched and why it decided this. */
	readonly reason: string;
	readonly rule?: RoutingRule | undefined;
	/** Matched signals, kept so a reader can audit the decision. */
	readonly evidence: readonly string[];
	readonly policySource: string;
	readonly integrations: RoutingIntegrations;
}

/**
 * Load the policy file.
 *
 * Missing file means "no routing configured" and every request runs automatically. A malformed
 * file fails the run: a routing table that silently degrades would send work to the wrong place.
 */
export async function loadRoutingPolicy(
	dir: string,
	file = "demand-routing.yaml",
): Promise<RoutingPolicy | undefined> {
	const path = join(dir, file);
	let raw: string;
	try {
		raw = await readFile(path, "utf8");
	} catch (error) {
		if (isMissingPath(error)) return undefined;
		throw error;
	}

	const checked = policySchema.safeParse(parse(raw));
	if (!checked.success) {
		const detail = checked.error.issues
			.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
			.join("; ");
		throw new Error(`分流策略无效：${path} —— ${detail}`);
	}
	for (const rule of checked.data.rules) {
		if (
			rule.when.any === undefined &&
			rule.when.all === undefined &&
			rule.when.kinds === undefined
		)
			throw new Error(`分流规则 ${rule.id} 没有条件，会命中所有需求`);
	}
	return checked.data;
}

function normalize(text: string): string {
	return text.toLowerCase();
}

function matchedSignals(text: string, signals: readonly string[]): string[] {
	return signals.filter((signal) => text.includes(normalize(signal)));
}

/**
 * Decide who handles this request.
 *
 * Rules are evaluated in file order and the first match wins, so priority is a visible editorial
 * decision rather than a scoring formula nobody can predict.
 */
export function routeDemand(
	facts: DemandFacts,
	policy: RoutingPolicy | undefined,
): DemandRoute {
	if (policy === undefined)
		return {
			route: "auto",
			reason: "未配置分流策略，按自动执行处理",
			evidence: [],
			policySource: "（未配置）",
			integrations: {},
		};

	const text = normalize(facts.input);
	for (const rule of policy.rules) {
		const kinds = rule.when.kinds ?? [];
		if (kinds.length > 0 && !kinds.includes(facts.kind)) continue;

		const any = rule.when.any ?? [];
		const all = rule.when.all ?? [];
		const anyHits = matchedSignals(text, any);
		const allHits = matchedSignals(text, all);

		if (any.length > 0 && anyHits.length === 0) continue;
		if (all.length > 0 && allHits.length !== all.length) continue;

		const evidence = [...anyHits, ...allHits];
		return {
			route: "manual",
			reason: `命中「${rule.title}」：${rule.why}`,
			rule,
			evidence: evidence.length === 0 ? [`任务类型：${facts.kind}`] : evidence,
			policySource: policy.source,
			integrations: policy.integrations,
		};
	}

	return {
		route: policy.default,
		reason:
			policy.default === "auto"
				? "未命中转派条件，按自动执行"
				: "策略默认转人工",
		evidence: [],
		policySource: policy.source,
		integrations: policy.integrations,
	};
}

function isMissingPath(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "ENOENT"
	);
}
