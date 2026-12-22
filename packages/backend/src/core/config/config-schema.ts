import { z } from "zod";
import { MANAGED_SKILL_DIR, PRODUCT_DIRS } from "./product-dirs.ts";

/** Settings files write `null` for "not set"; the schema folds it back into an absent key. */
export function optionalFromNull<T extends z.ZodType>(schema: T) {
	return z.preprocess(
		(value) => (value === null ? undefined : value),
		schema.optional(),
	);
}

/** A design-source provider: which tool, which file, and the token only the server keeps. */
export const designProviderSchema = z.object({
	id: z.string(),
	ref: z.string(),
	baseUrl: z.string().optional(),
	token: z.string().optional(),
});

/** Imported tokens: one DTCG file, resolved relative to the configuration. */
export const designSourceSchema = z.object({
	kind: z.literal("tokens-json"),
	path: z.string(),
});

const modelCompatSchema = z.object({
	thinkingFormat: z
		.enum([
			"ant-ling",
			"baseten",
			"chat-template",
			"deepseek",
			"openai",
			"openrouter",
			"qwen",
			"qwen-chat-template",
			"string-thinking",
			"together",
			"zai",
		])
		.optional(),
});

const modelSchema = z.object({
	alias: z.string().min(1),
	provider: z.string().min(1),
	providerName: z.string().optional(),
	baseUrl: z.string().url(),
	api: z.enum([
		"openai-completions",
		"openai-responses",
		"anthropic-messages",
		"google-generative-ai",
	]),
	modelId: z.string().min(1),
	contextWindow: z.number().int().positive().optional(),
	maxTokens: z.number().int().positive().optional(),
	reasoning: z.boolean().optional(),
	input: z
		.array(z.enum(["text", "image"]))
		.min(1)
		.optional(),
	compat: modelCompatSchema.optional(),
});

const skillPolicySchema = z.object({
	/** Prefix for newly created product skills; empty disables the prefix rule. */
	namespace: z.string().default(""),
	/** Publisher marker written on product skills; empty means no product namespace. */
	publisher: z.string().default(""),
	/** Ontology file below config/ontology; empty disables ontology binding. */
	ontologyFile: z.string().default(""),
});

const expertSchema = z.object({
	id: z
		.string()
		.regex(/^[a-z][a-z0-9-]*$/u, "专家 id 用小写字母、数字与连字符"),
	title: z.string().min(1),
	brief: z.string().min(1),
	model: z.string().optional(),
	skills: z.array(z.string()).default([]),
	mcp: z.array(z.string()).default([]),
	tools: z.array(z.string()).optional(),
	designTools: z.array(z.string()).optional(),
	thinkingLevel: z.enum(["off", "minimal", "low", "medium", "high"]).optional(),
});

const ruleLayerSchema = z.object({
	id: z.string().min(1),
	priority: z.number().int(),
	values: z.record(z.string(), z.unknown()),
	forbid: z.array(z.string()).optional(),
});

/**
 * Configuration file shape.
 *
 * Flat first: deep nesting means three edits for one change.
 * Paths may be relative and resolve against the configuration file's directory.
 */
export const fileConfigSchema = z.object({
	outDir: z.string().default("out"),
	database: z.string().default(".rendering/history.db"),
	/** Orchestration directory; defaults to config/workflows. */
	workflowDir: z.string().default(PRODUCT_DIRS.workflows),
	/** Default expert team id. */
	workflow: z.string().default("page"),
	/** Optional explicit total deadline in milliseconds; 0 disables it (default). */
	timeoutMs: z.number().int().nonnegative().default(0),
	/** Skill roots, earlier entries win. Bundled product skills come first, SDK installs second. */
	skillRoots: z
		.array(z.string())
		.default([PRODUCT_DIRS.builtinSkills, MANAGED_SKILL_DIR]),
	/** pi's global configuration directory (models, credentials). */
	agentDir: z.string().default(".pi/agent"),
	/** Root for per-run working directories. */
	workspaceRoot: z.string().default(".rendering/projects"),
	/** Keep the working directory after a run for debugging. */
	keepWorkspace: z.boolean().default(true),
	/** Maximum repair rounds when checks fail. */
	maxRepairRounds: z.number().int().min(0).max(5).default(2),
	/** Headless browsers this process may run at once; each one is a full Chrome. */
	browserConcurrency: z.number().int().min(1).max(64).optional(),
	/** Runs that may execute at once; 0 disables the queue. */
	maxConcurrentRuns: z.number().int().nonnegative().optional(),
	/** Which tool provides the design source (figma / penpot / opendesign); empty lets the model design. */
	designProvider: optionalFromNull(designProviderSchema),
	/** Colour mode: light / dark / auto (follow the system). */
	themeMode: z.enum(["light", "dark", "auto"]).default("light"),
	/** Design-system package id (config/design-systems/<id>), which fixes the brand language. */
	designSystem: z.string().default(""),
	/** Design template id (config/design-templates/<id>); empty picks one from request keywords. */
	template: optionalFromNull(z.string()),
	/** Component library for the implementation stage (antd / element-plus / vant / arkui). */
	uiKit: optionalFromNull(z.string()),
	thinkingLevel: z
		.enum(["off", "minimal", "low", "medium", "high"])
		.default("low"),
	/** Theme id; see THEMES in core/design-tokens.ts. */
	/** Delivery target: static-html | react-vite | vue-vite | arkts */
	target: z.string().default("react-vite"),
	/** Design source: imported Figma Variables / DTCG tokens override built-in theme entries. */
	designSource: optionalFromNull(designSourceSchema),
	theme: z.string().default("brand-blue"),
	/** Font scale step: sm | md | lg. */
	fontScale: z.enum(["sm", "md", "lg"]).default("md"),
	tools: optionalFromNull(z.array(z.string())),
	skillPolicy: skillPolicySchema.default({
		namespace: "",
		publisher: "",
		ontologyFile: "",
	}),
	models: z.array(modelSchema).optional(),
	experts: z.array(expertSchema).optional(),
	rules: z.array(ruleLayerSchema).optional(),
});

export type FileConfig = z.output<typeof fileConfigSchema>;
