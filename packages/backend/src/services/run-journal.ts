import { cp, mkdir, readdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { materializeModels } from "../core/agents/model-registry.ts";
import { fileConfigSchema } from "../core/config/config-schema.ts";
import type { RenderingConfig } from "../core/config/spec.ts";
import { taskOptionsSchema } from "../core/config/task-options.ts";
import type { QuestionForm } from "../core/run/questions.ts";
import type { RunStore } from "../core/run/run-store.ts";
import { statePaths } from "../core/run/state-paths.ts";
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

/** The configuration that survives a restart: everything except the live runtime object. */
export type SavedConfig = z.infer<typeof configSchema>;

const configSchema = fileConfigSchema
	.extend({
		rootDir: z.string(),
		databasePath: z.string(),
		models: fileConfigSchema.shape.models,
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
/**
 * Journals now live in the run row: one durable store instead of a file beside a database that
 * already records the same run. The file helpers remain for the one-time import below.
 */
/** A saved run's configuration over today's; fields added after that run keep today's value. */
export function resumeConfig(
	current: RenderingConfig,
	saved: SavedConfig,
): RenderingConfig {
	return {
		...current,
		...saved,
		browserConcurrency: saved.browserConcurrency ?? current.browserConcurrency,
		maxConcurrentRuns: saved.maxConcurrentRuns ?? current.maxConcurrentRuns,
		runtime: current.runtime,
	};
}

export function saveJournal(store: RunStore, journal: RunJournal): void {
	store.saveJournal(journal.id, journal);
}
export function readJournal(
	store: RunStore,
	id: string,
): RunJournal | undefined {
	const value = store.journal(id);
	return value === undefined ? undefined : journalSchema.parse(value);
}
/**
 * Runs created before the column existed left `execution.json` on disk. Import each file once,
 * never overwriting a value another worker already wrote, then keep the file as `.imported`.
 */
export async function importJournals(
	root: string,
	store: RunStore,
): Promise<void> {
	const paths = statePaths(root);
	let ids: string[];
	try {
		ids = await readdir(paths.runs);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
		throw error;
	}
	for (const id of ids) {
		const path = paths.journal(id);
		let text: string;
		try {
			text = await readFile(path, "utf8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
			throw error;
		}
		store.importJournal(id, journalSchema.parse(JSON.parse(text)));
		await rename(path, `${path}.imported`);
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
	const assetRoot = statePaths(config.rootDir).context(id);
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
	if (frozen.models !== undefined)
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
	return journal;
}
export function restoredSpec(journal: RunJournal) {
	return parseWorkflowSpec(journal.spec);
}
