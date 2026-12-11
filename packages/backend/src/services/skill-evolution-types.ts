import type {
	OntologyImpactEntry,
	SkillOntology,
	SkillOntologyMatch,
} from "../core/skills/skill-ontology.ts";

/** Browser-safe shapes for the skill evolution endpoints. */

interface SkillEvolutionCatalogEntry {
	readonly name: string;
	readonly description: string;
	readonly version: string;
	readonly editable: boolean;
	readonly body: string;
	readonly hash: string;
	readonly bindings: readonly SkillOntology["bindings"][number][];
}

interface SkillEvolutionCatalog {
	readonly ontology: SkillOntology | undefined;
	readonly skills: readonly SkillEvolutionCatalogEntry[];
}

interface SkillEvolutionImpact {
	readonly impact: readonly OntologyImpactEntry[];
}

interface SkillEvolutionSaveResult {
	readonly name: string;
	readonly version: string;
	readonly hash: string;
	readonly path: string;
	readonly concepts: readonly string[];
	readonly stages: readonly string[];
}

export interface SkillEvolutionService {
	catalog(): Promise<SkillEvolutionCatalog>;
	impact(input: unknown): Promise<SkillEvolutionImpact>;
	match(input: unknown): Promise<SkillOntologyMatch>;
	save(input: unknown): Promise<SkillEvolutionSaveResult>;
}
