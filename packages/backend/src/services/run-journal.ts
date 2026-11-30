import { cp, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { materializeModels } from "../core/agents/model-registry.ts";
import { fileConfigSchema } from "../core/config/config-schema.ts";
import type { RenderingConfig } from "../core/config/spec.ts";
import { taskOptionsSchema } from "../core/config/task-options.ts";
import type { QuestionForm } from "../core/run/questions.ts";
import {
	parseWorkflowSpec,
	type WorkflowSpec,
} from "../core/run/workflow-spec.ts";
import { loadContractRelease } from "../core/skills/contract-release.ts";
import { contractRegistrySchema } from "../core/skills/skill-contracts.ts";
import type { Skill } from "../core/skills/skill-registry.ts";
import { skillMetaSchema } from "../core/skills/skill-schema.ts";
import {
	type ConversationMemory,
	conversationMemorySchema,
} from "./conversation-memory.ts";

const configSchema = fileConfigSchema
	.extend({
		rootDir: z.string(),
		databasePath: z.string(),
		models: fileConfigSchema.shape.models.unwrap(),
		experts: z.array(
			fileConfigSchema.shape.experts
				.unwrap()
				.element.extend({ instructions: z.string().optional() }),
		),
		rules: z.array(
			fileConfigSchema.shape.rules
				.unwrap()
				.element.transform(({ forbid, ...rest }) => ({
					...rest,
					...(forbid === undefined ? {} : { forbid }),
				})),
		),
	})
	.transform(({ tools, thinkingLevel, ...rest }) => ({
		...rest,
		...(tools === undefined ? {} : { tools }),
		...(thinkingLevel === undefined ? {} : { thinkingLevel }),
	}));
const formSchema = z.object({
	id: z.string(),
	title: z.string(),
	questions: z.array(
		z.object({
			id: z.string(),
			label: z.string(),
			type: z.enum(["text", "radio", "multi"]),
			options: z.array(z.string()),
			required: z.boolean(),
			placeholder: z.string().optional(),
			default: z.string().optional(),
		}),
	),
});
const journalSchema = z.object({
	version: z.literal(1),
	id: z.string(),
	project: z.string(),
	text: z.string(),
	input: z.string(),
	task: taskOptionsSchema,
	config: configSchema,
	runtimeId: z.string(),
	spec: z.string(),
	skills: z.array(
		z.object({ meta: skillMetaSchema, body: z.string(), dir: z.string() }),
	),
	assetRoot: z.string(),
	contracts: contractRegistrySchema.nullable().optional(),
	workspace: z.string(),
	activeMs: z.number(),
	nodeLimitsDisabled: z.boolean().optional(),
	runTimeoutDisabled: z.boolean().optional(),
	amendment: z
		.object({
			id: z.string(),
			nodes: z.array(z.string()),
			answers: z.record(z.string(), z.string()),
		})
		.optional(),
	form: formSchema.optional(),
	resume: z.boolean(),
	memory: conversationMemorySchema,
});
export type RunJournal = Omit<z.infer<typeof journalSchema>, "form"> & {
	form?: QuestionForm | undefined;
};
function journalPath(root: string, id: string) {
	return join(root, ".rendering", "runs", id, "execution.json");
}
export async function saveJournal(root: string, journal: RunJournal) {
	const path = journalPath(root, journal.id);
	await mkdir(join(path, ".."), { recursive: true, mode: 0o700 });
	await writeFile(`${path}.tmp`, JSON.stringify(journal), { mode: 0o600 });
	await rename(`${path}.tmp`, path);
}
export async function readJournal(
	root: string,
	id: string,
): Promise<RunJournal | undefined> {
	try {
		return journalSchema.parse(
			JSON.parse(await readFile(journalPath(root, id), "utf8")),
		);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw error;
	}
}
export async function freezeExecution(input: {
	config: RenderingConfig;
	id: string;
	project: string;
	text: string;
	effectiveInput: string;
	task: z.infer<typeof taskOptionsSchema>;
	spec: WorkflowSpec;
	skills: readonly Skill[];
	workspace: string;
	memory: ConversationMemory;
}): Promise<RunJournal> {
	const { config, id, spec } = input;
	const contracts = await loadContractRelease(config.rootDir);
	const assetRoot = join(config.rootDir, ".rendering", "runs", id, "context");
	await mkdir(assetRoot, { recursive: true, mode: 0o700 });
	for (const name of [
		"ontology",
		"design-systems",
		"design-templates",
		"policies",
		"standards",
	]) {
		try {
			await cp(
				join(config.rootDir, "config", name),
				join(assetRoot, "config", name),
				{ recursive: true },
			);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
	}
	try {
		await cp(
			join(config.rootDir, "config/devices.json"),
			join(assetRoot, "config/devices.json"),
		);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
	}
	const skills = await Promise.all(
		input.skills.map(async (skill) => {
			const dir = join(assetRoot, "skills", skill.meta.name);
			await cp(skill.dir, dir, { recursive: true });
			return { ...skill, dir };
		}),
	);
	// Pick through the validated configuration schema: live runtimes, answerers and provider keys never reach disk.
	const frozen = configSchema.parse({
		...config,
		designProvider: config.designProvider
			? {
					id: config.designProvider.id,
					ref: config.designProvider.ref,
					...(config.designProvider.baseUrl
						? { baseUrl: config.designProvider.baseUrl }
						: {}),
				}
			: undefined,
	});
	materializeModels(frozen.models, join(assetRoot, "models"));
	const journal: RunJournal = {
		version: 1,
		id,
		project: input.project,
		text: input.text,
		input: input.effectiveInput,
		task: input.task,
		config: frozen,
		runtimeId: config.runtime.id,
		spec: JSON.stringify(spec),
		skills,
		contracts: contracts ?? null,
		assetRoot,
		workspace: input.workspace,
		activeMs: 0,
		resume: false,
		memory: input.memory,
	};
	await saveJournal(config.rootDir, journal);
	return journal;
}
export function restoredSpec(journal: RunJournal) {
	return parseWorkflowSpec(journal.spec);
}
