import { z } from "zod";
import { ontologyStages } from "../core/skills/skill-ontology.ts";
import type { ContractChangeReport } from "./skill-contract-types.ts";

/** Browser-safe shapes for the skill update assistant; the service owns models and files. */

export const targetName = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
const changeSchema = z.object({
	name: targetName,
	description: z.string(),
	before: z.string(),
	after: z.string(),
	reason: z.string(),
	summary: z.string(),
	expectedHash: z.string().regex(/^[a-f0-9]{64}$/u),
	concepts: z.array(z.string()),
	stages: z.array(z.enum(ontologyStages)),
	previous: z.object({
		description: z.string(),
		concepts: z.array(z.string()).min(1),
		stages: z.array(z.enum(ontologyStages)).min(1),
	}),
});
const impactSchema = z.array(
	z.object({
		skill: z.string(),
		direct: z.boolean(),
		path: z.array(z.string()),
		concepts: z.array(z.string()),
		checks: z.array(z.string()),
		experts: z.array(z.string()),
	}),
);
export const proposalSchema = z.object({
	id: z.string().uuid(),
	text: z.string(),
	summary: z.string(),
	concepts: z.array(z.string()),
	createdAt: z.string(),
	changes: z.array(changeSchema).min(1),
	contextRevision: z.string(),
	impact: impactSchema,
	reverts: z.string().uuid().optional(),
});

export type SkillUpdateProposal = z.infer<typeof proposalSchema>;

export type SkillAssistantResult =
	| { readonly kind: "proposal"; readonly proposal: SkillUpdateProposal }
	| {
			readonly kind: "contract-proposal";
			readonly summary: string;
			readonly report: ContractChangeReport;
	  }
	| { readonly kind: "clarification"; readonly message: string };

export interface SkillUpdateReceipt {
	readonly id: string;
	readonly savedAt: string;
	readonly contextRevision: string;
	readonly skills: readonly {
		readonly name: string;
		readonly version: string;
		readonly path: string;
		readonly hash: string;
	}[];
}

export interface SkillAssistantService {
	dispatch(input: unknown): Promise<{
		readonly kind: "page" | "skill-update" | "clarify";
	}>;
	assist(input: unknown, signal?: AbortSignal): Promise<SkillAssistantResult>;
	revert(input: unknown): Promise<SkillUpdateProposal>;
	apply(input: unknown): Promise<SkillUpdateReceipt>;
}
