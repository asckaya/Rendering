import { z } from "zod";
import {
	ELEMENT_TAG,
	ELEMENT_TEXT_MAX,
	isElementPath,
} from "../design/element-path.ts";
import { designSourceSchema, fileConfigSchema } from "./config-schema.ts";

const TASK_TYPES = [
	"auto",
	"page",
	"review",
	"requirements",
	"competitive",
	"document",
] as const;
export type TaskType = (typeof TASK_TYPES)[number];

/** Missing task fields inherit preferences; they must never inject schema defaults. */
export const taskOptionsSchema = z
	.object({
		/** Explicit task entry; document tasks route to the documents workflow unless workflow is set. */
		taskType: z.enum(TASK_TYPES).optional(),
		attachmentIds: z.array(z.string().uuid()).max(6).optional(),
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
						/** The pointed element is itself a block, so it carries its own anchor. */
						uiId: z.string().min(1).max(120).optional(),
						/** Block the element sits in, kept apart from the element address. */
						region: z.string().min(1).max(120).optional(),
						/** Element-level target, so anything on the page can be reworked. */
						tag: z.string().regex(ELEMENT_TAG).optional(),
						path: z.string().refine(isElementPath).optional(),
						text: z.string().trim().min(1).max(ELEMENT_TEXT_MAX).optional(),
						comment: z.string().trim().min(1).max(2000),
					})
					.strict()
					.refine(
						(value) =>
							value.uiId !== undefined ||
							(value.tag !== undefined && value.path !== undefined),
						{ message: "修改意见需要指向一个区块或页面上的具体元素" },
					),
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
		designSource: designSourceSchema.nullable().optional(),
		additionalSkills: z.array(z.string().min(1)).max(100).optional(),
		instructions: z
			.array(z.string().trim().min(1).max(2000))
			.max(30)
			.optional(),
	})
	.strict();

export type TaskOptions = z.output<typeof taskOptionsSchema>;
export type ElementFeedback = NonNullable<TaskOptions["feedback"]>[number];
