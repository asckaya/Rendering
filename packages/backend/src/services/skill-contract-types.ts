import type { ContractAssessment } from "../core/skills/skill-contracts.ts";

/** Browser-safe shapes for the contract change review endpoints. */

interface ContractChangeAffectedSkill {
	readonly skill: string;
	readonly path: readonly string[];
	readonly direct: boolean;
	readonly action: "retest" | "review" | "adapt" | "retain";
	readonly experts: readonly string[];
	readonly workflows: readonly string[];
}

export interface ContractChangeReport {
	readonly id: string;
	readonly createdAt: string;
	readonly baseRevision: string;
	readonly revision: string;
	readonly contextRevision: string;
	readonly canActivate: boolean;
	readonly blockers: readonly string[];
	readonly affected: readonly ContractChangeAffectedSkill[];
	readonly assessments: readonly ContractAssessment[];
	readonly validationScope: "schema-and-fixtures";
}
