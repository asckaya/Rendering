import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import {
	type Ask,
	type Question,
	type QuestionForm,
	renderAnswers,
} from "../run/questions.ts";

const parameters = {
	type: "object",
	properties: {
		id: {
			type: "string",
			minLength: 1,
			description: "表单 id，小写短横线，例如 scope、pricing-rules",
		},
		title: {
			type: "string",
			minLength: 1,
			description: "表单标题，一句话说清在确认什么",
		},
		questions: {
			type: "array",
			minItems: 1,
			items: {
				type: "object",
				properties: {
					id: { type: "string", minLength: 1 },
					label: { type: "string", minLength: 1 },
					type: { type: "string", enum: ["text", "multi", "radio"] },
					options: { type: "array", items: { type: "string" } },
					required: { type: "boolean" },
					placeholder: { type: "string" },
				},
				required: ["id", "label"],
				additionalProperties: false,
			},
		},
	},
	required: ["id", "title", "questions"],
	additionalProperties: false,
};

/**
 * Asking is a tool, not a formatting trick: the run pauses on the call and continues with the
 * answers as the tool result, so an expert can ask at any point instead of remembering a syntax.
 */
export function createAskTool(ask: Ask): ToolDefinition {
	return {
		name: "ask",
		label: "追问用户",
		description:
			"缺少关键信息时向用户提问并等待回答。调用会暂停本次运行，直到用户填写表单。信息已经足够时不要调用。",
		promptSnippet: "ask — 缺少关键信息时向用户提问并等待回答",
		promptGuidelines: [
			"只有答案会改变产物时才提问；已经确认过的内容不要重复问。",
			"选项题用 type: multi，用户可多选并自行补充。",
		],
		parameters,
		async execute(_toolCallId, input) {
			const form = toForm(input);
			const answers = await ask(form);
			if (answers === undefined) {
				return {
					content: [
						{
							type: "text" as const,
							text: "用户没有回答（已取消或超时），按现有信息继续。",
						},
					],
					details: {},
				};
			}
			return {
				content: [
					{ type: "text" as const, text: renderAnswers(form, answers) },
				],
				details: { formId: form.id },
			};
		},
	};
}

/** The model can only reach this through the schema above, but the boundary still validates. */
function toForm(input: unknown): QuestionForm {
	if (typeof input !== "object" || input === null)
		throw new Error("ask 需要 id、title 和 questions");
	const record = input as Record<string, unknown>;
	const id = text(record.id, "id");
	const title = text(record.title, "title");
	const raw = record.questions;
	if (!Array.isArray(raw) || raw.length === 0)
		throw new Error("ask 至少需要一个 question");
	return { id, title, questions: raw.map(toQuestion) };
}

function toQuestion(entry: unknown, index: number): Question {
	if (typeof entry !== "object" || entry === null)
		throw new Error(`questions[${index}] 不是对象`);
	const record = entry as Record<string, unknown>;
	const type = record.type;
	const options = record.options;
	return {
		id: text(record.id, `questions[${index}].id`),
		label: text(record.label, `questions[${index}].label`),
		type: type === "text" || type === "radio" ? type : "multi",
		options: Array.isArray(options)
			? options.filter((item): item is string => typeof item === "string")
			: [],
		required: record.required === true,
		...(typeof record.placeholder === "string"
			? { placeholder: record.placeholder }
			: {}),
	};
}

function text(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim().length === 0)
		throw new Error(`${field} 不能为空`);
	return value.trim();
}
