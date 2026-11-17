import { z } from "zod";
import { MANAGED_SKILL_DIR, PRODUCT_DIRS } from "./product-dirs";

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
	/** Total budget for one run; long pages take a while, so 60 minutes by default. */
	timeoutMs: z.number().int().positive().default(3_600_000),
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
	/** Which tool provides the design source (figma / penpot / opendesign); empty lets the model design. */
	designProvider: z
		.object({
			id: z.string(),
			ref: z.string(),
			baseUrl: z.string().optional(),
			token: z.string().optional(),
		})
		.optional(),
	/** Colour mode: light / dark / auto (follow the system). */
	themeMode: z.enum(["light", "dark", "auto"]).default("light"),
	/** Design-system package id (config/design-systems/<id>), which fixes the brand language. */
	designSystem: z.string().default("eastern"),
	/** Design template id (config/design-templates/<id>); empty picks one from request keywords. */
	template: z.string().optional(),
	/** Component library for the implementation stage (antd / element-plus / vant / arkui). */
	uiKit: z.string().optional(),
	thinkingLevel: z
		.enum(["off", "minimal", "low", "medium", "high"])
		.default("low"),
	/** Theme id; see THEMES in core/design-tokens.ts. */
	/** Delivery target: static-html | react-vite | vue-vite | arkts */
	target: z.string().default("static-html"),
	/** Design source: imported Figma Variables / DTCG tokens override built-in theme entries. */
	designSource: z
		.object({ kind: z.literal("tokens-json"), path: z.string() })
		.optional(),
	theme: z.string().default("brand-blue"),
	/** Font scale step: sm | md | lg. */
	fontScale: z.enum(["sm", "md", "lg"]).default("md"),
	tools: z.array(z.string()).optional(),
	models: z.array(modelSchema).optional(),
	experts: z.array(expertSchema).optional(),
	rules: z.array(ruleLayerSchema).optional(),
});

export type FileConfig = z.output<typeof fileConfigSchema>;
