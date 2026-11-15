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
	/** radio / text / multi。 */
	readonly type: "radio" | "text" | "multi";
	readonly options: readonly string[];
	readonly required: boolean;
	readonly placeholder?: string;
	readonly default?: string;
}

export interface QuestionForm {
	readonly id: string;
	readonly title: string;
	readonly questions: readonly Question[];
}

export type Answers = Readonly<Record<string, string>>;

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

		const type =
			item.type === "radio" || item.type === "multi"
				? (item.type as "radio" | "multi")
				: "text";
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
