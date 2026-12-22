import pLimit from "p-limit";

export interface Question {
	readonly id: string;
	readonly label: string;
	/** Workflow decisions may be exclusive. The expert ask tool uses text and multi. */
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

export type ExpertAnswerer = (
	form: QuestionForm,
	context: { step: string; ordinal: number; signal: AbortSignal },
) => Promise<Answers | undefined>;

/** Undefined means the question was cancelled or timed out. */
export type Ask = (form: QuestionForm) => Promise<Answers | undefined>;

// Parallel graph nodes mutate separate snapshots. Keep one form open per run
// and give each answer a distinct key so merging their snapshots preserves both.
export function createRunQuestions() {
	const live: Record<number, string> = {};
	return {
		enqueue: pLimit(1),
		record(log: Record<number, string>, text: string) {
			Object.assign(live, log);
			const next = Math.max(0, ...Object.keys(live).map(Number)) + 1;
			log[next] = text;
			live[next] = text;
			return live;
		},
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
