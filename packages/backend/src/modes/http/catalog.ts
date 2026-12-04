import type { ExpertConfig } from "../../core/config/expert-config.ts";
import type { ThemeDefinition } from "../../core/design/design-tokens.ts";
import {
	type Skill,
	skillDesignSystems,
} from "../../core/skills/skill-registry.ts";

/**
 * Catalog DTOs.
 *
 * The three read-only catalogs are served as-is to the web client, so their shape is a protocol
 * contract: it lives here, is exported through `contracts.ts`, and the client does not restate it.
 * Optional domain fields become explicit `null` so the client never has to distinguish
 * "absent" from "empty".
 */

/** One expert as the settings UI edits it. */
export interface ExpertInfo {
	readonly id: string;
	readonly title: string;
	readonly brief: string;
	readonly instructions: string | null;
	readonly model: string | null;
	readonly skills: readonly string[];
	readonly mcp: readonly string[];
}

/** What a skill picker needs: the name to reference and the line that explains it. */
export interface SkillInfo {
	readonly name: string;
	readonly description: string;
	/** Design-system ids this skill is scoped to; empty means every system. */
	readonly designSystems: readonly string[];
}

export interface ThemeInfo {
	readonly id: string;
	readonly name: string;
}

export const expertInfo = (expert: ExpertConfig): ExpertInfo => ({
	id: expert.id,
	title: expert.title,
	brief: expert.brief,
	instructions: expert.instructions ?? null,
	model: expert.model ?? null,
	skills: expert.skills,
	mcp: expert.mcp,
});

export const skillInfo = (skill: Skill): SkillInfo => ({
	name: skill.meta.name,
	description: skill.meta.description,
	designSystems: skillDesignSystems(skill),
});

export const themeInfo = (theme: ThemeDefinition): ThemeInfo => ({
	id: theme.id,
	name: theme.name,
});
