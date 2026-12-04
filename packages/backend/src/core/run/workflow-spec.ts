import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { z } from "zod";

/**
 * Orchestration spec.
 *
 * How an expert team runs is no longer hard-coded: order, roles, models, tools, files read and written
 * and repair rounds all come from `config/workflows/<id>.yaml`. Editing YAML changes the orchestration
 * without touching TypeScript.
 */
const stepSchema = z.object({
	id: z.string().min(1),
	dependsOn: z.array(z.string().min(1)).optional(),
	retrySafe: z.boolean().optional(),
	budget: z
		.object({
			timeoutMs: z.number().int().positive().optional(),
			maxTools: z.number().int().nonnegative().optional(),
			maxOutputChars: z.number().int().positive().optional(),
			retries: z.number().int().min(0).max(3).optional(),
		})
		.optional(),
	title: z.string().min(1),
	/** Step kind, which decides the executor. */
	kind: z.enum(["agent", "checks", "browser", "repair", "deliver", "internal"]),
	/** Which expert executes this step. */
	role: z.string().optional(),
	/** Overrides the expert's default model. */
	model: z.string().optional(),
	/** Tools allowed for this step. */
	tools: z.array(z.string()).optional(),
	skills: z.array(z.string()).optional(),
	mcp: z.array(z.string()).optional(),
	/** Which files are read and written; pointer prompts are built from this. */
	read: z.array(z.string()).optional(),
	write: z.array(z.string()).optional(),
	/** Additional requirements appended to the prompt. */
	instructions: z.array(z.string()).optional(),
	/** Step parameters such as repair rounds or breakpoint widths. */
	params: z.record(z.string(), z.unknown()).optional(),
	/** When false the step is skipped, which makes it easy to disable a stage temporarily. */
	enabled: z.boolean().default(true),
});

const specSchema = z.object({
	id: z.string().min(1),
	/** Registered workflow plugin that executes this spec. */
	plugin: z.string().min(1).default("page"),
	title: z.string().min(1),
	description: z.string().default(""),
	engine: z.literal("langgraph").optional(),
	concurrency: z.number().int().min(1).max(8).optional(),
	approvalBefore: z.string().min(1).optional(),
	approveDelivery: z.boolean().optional(),
	steps: z.array(stepSchema).min(1),
});

export type StepSpec = z.infer<typeof stepSchema>;
export type WorkflowSpec = z.infer<typeof specSchema>;

/** Load by id from a directory; unreadable files produce an understandable error. */
export async function loadWorkflowSpec(
	dir: string,
	id: string,
): Promise<WorkflowSpec> {
	const path = join(dir, `${id}.yaml`);
	let raw: string;

	try {
		raw = await readFile(path, "utf8");
	} catch {
		throw new Error(`找不到编排文件：${path}`);
	}

	return parseWorkflowSpec(raw, path);
}

export function parseWorkflowSpec(
	raw: string,
	source = "workflow",
): WorkflowSpec {
	const parsed = specSchema.safeParse(parse(raw));

	if (!parsed.success) {
		const issues = parsed.error.issues
			.map((issue) => `${issue.path.join(".") || "(根)"}：${issue.message}`)
			.join("；");
		throw new Error(`编排文件格式不对（${source}）：${issues}`);
	}

	const seen = new Set<string>();
	for (const step of parsed.data.steps) {
		if (seen.has(step.id))
			throw new Error(`编排文件里步骤 id 重复：${step.id}（${source}）`);
		seen.add(step.id);
	}

	const complete = new Set<string>();
	const remaining = new Set(
		parsed.data.steps.filter((item) => item.enabled).map((item) => item.id),
	);
	while (remaining.size) {
		const ready = parsed.data.steps.filter(
			(item) =>
				remaining.has(item.id) &&
				(item.dependsOn ?? []).every((id) => complete.has(id)),
		);
		if (!ready.length)
			throw new Error("编排依赖存在循环、引用未启用或不存在的步骤");
		for (const item of ready) {
			complete.add(item.id);
			remaining.delete(item.id);
		}
	}
	if (parsed.data.approvalBefore !== undefined) {
		if (parsed.data.engine !== "langgraph")
			throw new Error("人工确认需要使用 langgraph 编排引擎");
		if (
			!parsed.data.steps.some(
				(item) => item.id === parsed.data.approvalBefore && item.enabled,
			)
		)
			throw new Error("人工确认必须引用已启用的步骤");
	}
	return parsed.data;
}

/** Keep enabled steps only, in file order. */
export function activeSteps(spec: WorkflowSpec): readonly StepSpec[] {
	return spec.steps.filter((step) => step.enabled);
}

/** Read a whole directory so the UI can list every expert team. */
export async function loadWorkflowSpecs(
	dir: string,
): Promise<readonly WorkflowSpec[]> {
	const { readdir } = await import("node:fs/promises");
	const files = (await readdir(dir).catch(() => [] as string[])).filter(
		(file) => file.endsWith(".yaml"),
	);

	const specs: WorkflowSpec[] = [];
	for (const file of files) {
		try {
			specs.push(await loadWorkflowSpec(dir, file.replace(/\.yaml$/u, "")));
		} catch {
			// One broken file does not affect other workflows; the error surfaces when that file is loaded explicitly.
		}
	}
	return specs;
}
