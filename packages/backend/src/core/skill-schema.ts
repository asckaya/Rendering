import { z } from "zod";

/**
 * The subset of Agent Skills frontmatter we use.
 * Only fields we really consume are declared; the rest are dropped while parsing.
 */
export const skillMetaSchema = z.object({
	name: z
		.string()
		.min(1)
		.max(64)
		.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, "技能名只能是小写字母、数字与连字符"),
	description: z.string().min(1).max(1024),
	license: z.string().min(1).optional(),
	compatibility: z.string().max(500).optional(),
	metadata: z.record(z.string(), z.string()).optional(),
	"allowed-tools": z.string().optional(),
	"disable-model-invocation": z.boolean().optional(),
});

export type SkillMeta = z.output<typeof skillMetaSchema>;
