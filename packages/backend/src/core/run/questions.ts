/**
 * Structured questions.
 *
 * The model emits a `<question-form>` block, the host parses it into questions, collects answers
 * and folds them back into the conversation. One rule: **ask only when the answer changes the outcome**.
 *
 * Format (same as OpenDesign, so the two can interoperate later):
 *
 * ```html
 * <question-form id="discovery" title="Quick alignment">
 * { "questions": [ { "id": "goal", "label": "What should this page drive?", "type": "text" } ] }
 * </question-form>
 * ```
 */
export interface Question {
	readonly id: string;
	readonly label: string;
	/** All choice questions are multi-select; radio is accepted only as model input. */
	readonly type: "radio" | "text" | "multi";
	readonly options: readonly string[];
	readonly required: boolean;
	readonly placeholder?: string | undefined;
	readonly default?: string | undefined;
}

export interface QuestionForm {
	readonly id: string;
	readonly title: string;
	readonly questions: readonly Question[];
}

export type Answers = Readonly<Record<string, string>>;

/** Ask the person running the task; undefined means nobody is listening or they cancelled. */
export type Ask = (form: QuestionForm) => Promise<Answers | undefined>;

/** Shared by discovery and specialist follow-up questions. */
export const QUESTION_GUIDANCE = [
	"# 澄清与补充规则",
	"缺少关键信息时调用 ask 工具提问：调用会暂停运行并等待用户填写，答案作为工具结果返回。不要靠猜。",
	"先读本轮累计需求，已经回答的内容不要重复问。后续回答默认补充，前面未被明确取消的要求继续有效。",
	"功能、计算类型、模块、受众、业务场景等选项默认用 type: multi，可同时选择多项。不要把组合需求强迫成单选。",
	"所有选项题统一用 type: multi，不使用单选。每道选项题都允许用户自行补充，用户可只填写补充内容。出现互斥选择时进一步确认，不擅自删除选择。自由问答用 type: text。",
	"后续回答不得因为没再提到某项就删掉它；冲突时询问是追加、替换还是取消，未确认不得擅自删减。",
	'示例：<question-form id="scope">{"questions":[{"id":"modules","label":"需要哪些功能？（可多选）","type":"multi","options":["输入表单","结果汇总","图表","导出","历史记录"],"required":true}]}</question-form>',
].join("\n");

const FORM = /<question-form\b([^>]*)>([\s\S]*?)<\/question-form>/u;
const ATTRIBUTE = /([\w-]+)\s*=\s*"([^"]*)"/gu;

/** Find a form in a reply; undefined when there is none. */
export function parseQuestionForm(text: string): QuestionForm | undefined {
	const match = FORM.exec(text);
	if (match === null) return undefined;

	const attributes: Record<string, string> = {};
	for (const item of (match[1] ?? "").matchAll(ATTRIBUTE)) {
		if (item[1] !== undefined && item[2] !== undefined)
			attributes[item[1]] = item[2];
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse((match[2] ?? "").trim());
	} catch {
		return undefined;
	}

	const raw = parsed as { questions?: unknown };
	if (!Array.isArray(raw.questions)) return undefined;

	const questions: Question[] = [];
	for (const entry of raw.questions) {
		const item = entry as Record<string, unknown>;
		if (typeof item.id !== "string" || typeof item.label !== "string") continue;

		const options = Array.isArray(item.options)
			? item.options
					.map((option) =>
						typeof option === "string"
							? option
							: ((option as { label?: string; value?: string }).label ??
								(option as { value?: string }).value ??
								""),
					)
					.filter((option) => option.length > 0)
			: [];

		const type =
			options.length > 0 || item.type === "radio" || item.type === "multi"
				? "multi"
				: "text";

		questions.push({
			id: item.id,
			label: item.label,
			type,
			options,
			required: item.required === true,
			...(typeof item.placeholder === "string"
				? { placeholder: item.placeholder }
				: {}),
			...(typeof item.default === "string" ? { default: item.default } : {}),
		});
	}

	if (questions.length === 0) return undefined;

	return {
		id: attributes.id ?? "form",
		title: attributes.title ?? "需要确认几件事",
		questions,
	};
}

/** Fold answers into a block appended to the following prompt. */
export function renderAnswers(form: QuestionForm, answers: Answers): string {
	const lines = ["以下是用户对提问的回答："];

	for (const question of form.questions) {
		const answer = answers[question.id]?.trim();
		lines.push(
			`- ${question.label} → ${answer === undefined || answer.length === 0 ? "未回答" : answer}`,
		);
	}

	return lines.join("\n");
}

/** Whether all required answers exist; returns the missing ids when not. */
export function missingAnswers(
	form: QuestionForm,
	answers: Answers,
): readonly string[] {
	return form.questions
		.filter((question) => question.required)
		.filter((question) => (answers[question.id] ?? "").trim().length === 0)
		.map((question) => question.id);
}

/** Remove the form block from a reply, leaving only prose. */
export function stripQuestionForm(text: string): string {
	return text.replace(FORM, "").trim();
}
