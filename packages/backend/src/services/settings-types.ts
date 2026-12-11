import type { z } from "zod";
import {
	designProviderSchema,
	fileConfigSchema,
	optionalFromNull,
} from "../core/config/config-schema.ts";
import type { DesignSystemInfo } from "../core/design/design-system.ts";
import type { ThemeInfo } from "../core/design/design-tokens.ts";

/** Browser-safe shapes for the settings screen; the service owns the files and validation. */

export const settingsSchema = fileConfigSchema
	.omit({
		database: true,
		skillPolicy: true,
		agentDir: true,
		workspaceRoot: true,
		outDir: true,
		workflowDir: true,
		designProvider: true,
	})
	.extend({
		designProvider: optionalFromNull(
			designProviderSchema.omit({ token: true }),
		),
	})
	.strict();

export type EditableSettings = z.output<typeof settingsSchema>;

interface SettingsCredential {
	readonly provider: string;
	readonly configured: boolean;
}

interface SettingsCatalogSkill {
	readonly name: string;
	readonly description: string;
	readonly designSystems: readonly string[];
}

interface SettingsCatalogTool {
	readonly id: string;
	readonly title: string;
	readonly description: string;
}

interface SettingsExpertReference {
	readonly expertId: string;
	readonly workflowId: string;
	readonly workflowTitle: string;
}

interface SettingsCatalogWorkflow {
	readonly id: string;
	readonly title: string;
	readonly available: boolean;
	readonly reason: string;
}

interface SettingsCatalog {
	readonly expertReferences: readonly SettingsExpertReference[];
	readonly skills: readonly SettingsCatalogSkill[];
	readonly builtinSkillRoot: string;
	readonly tools: readonly SettingsCatalogTool[];
	readonly designSystems: readonly DesignSystemInfo[];
	readonly templates: readonly string[];
	readonly themes: readonly ThemeInfo[];
	readonly targets: readonly {
		readonly id: string;
		readonly title: string;
	}[];
	readonly uiKits: readonly {
		readonly id: string;
		readonly title: string;
		readonly targets: readonly string[];
	}[];
	readonly designProviders: readonly {
		readonly id: string;
		readonly title: string;
		readonly available: boolean;
		readonly unavailableReason: string | undefined;
	}[];
	readonly workflows: readonly SettingsCatalogWorkflow[];
}

export interface SettingsSnapshot {
	readonly settings: EditableSettings;
	readonly revision: string;
	readonly paths: {
		readonly database: string;
		readonly workspace: string;
		readonly credentials: string;
	};
	readonly locked: readonly string[];
	readonly credentials: readonly SettingsCredential[];
	readonly catalog: SettingsCatalog;
}
