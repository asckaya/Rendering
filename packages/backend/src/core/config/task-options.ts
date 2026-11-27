import { z } from "zod";
import { fileConfigSchema } from "./config-schema";

/** Missing task fields inherit preferences; they must never inject schema defaults. */
export const taskOptionsSchema = z
	.object({
		conversation: z.enum(["continue", "new"]).optional(),
		parentRunId: z
			.string()
			.regex(/^[a-zA-Z0-9_-]{1,100}$/)
			.optional(),
		feedback: z
			.array(
				z
					.object({
						sourceRunId: z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/),
						scope: z.literal("run"),
						file: z.string().min(1).max(240),
						uiId: z.string().min(1).max(120),
						comment: z.string().trim().min(1).max(2000),
					})
					.strict(),
			)
			.max(10)
			.optional(),
		target: fileConfigSchema.shape.target.removeDefault().optional(),
		designSystem: fileConfigSchema.shape.designSystem
			.removeDefault()
			.optional(),
		theme: fileConfigSchema.shape.theme.removeDefault().optional(),
		themeMode: fileConfigSchema.shape.themeMode.removeDefault().optional(),
		fontScale: fileConfigSchema.shape.fontScale.removeDefault().optional(),
		workflow: fileConfigSchema.shape.workflow.removeDefault().optional(),
		template: z.string().min(1).nullable().optional(),
		uiKit: z.string().min(1).nullable().optional(),
		designProvider: z
			.object({
				id: z.string().min(1),
				ref: z.string().trim().min(1),
				baseUrl: z.string().url().optional(),
			})
			.strict()
			.nullable()
			.optional(),
		designSource: fileConfigSchema.shape.designSource
			.unwrap()
			.nullable()
			.optional(),
		additionalSkills: z.array(z.string().min(1)).max(100).optional(),
		instructions: z
			.array(z.string().trim().min(1).max(2000))
			.max(30)
			.optional(),
	})
	.strict();

export type TaskOptions = z.output<typeof taskOptionsSchema>;
export type ElementFeedback = NonNullable<TaskOptions["feedback"]>[number];
