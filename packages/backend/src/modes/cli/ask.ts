import { createInterface } from "node:readline/promises";
import type { Answers, QuestionForm } from "../../core/run/questions.ts";

/**
 * Clarification loop in the terminal.
 *
 * Enabled only when stdin is a TTY: pipes and CI cannot answer, and waiting would hang,
 * so questions are skipped and the run continues with what it has.
 */
export function readlineAnswerer(): (
	form: QuestionForm,
) => Promise<Answers | undefined> {
	return async (form) => {
		if (!process.stdin.isTTY) return undefined;

		const rl = createInterface({
			input: process.stdin,
			output: process.stdout,
		});
		const answers: Record<string, string> = {};

		try {
			console.log(`\n${form.title}`);
			for (const question of form.questions) {
				const suffix = question.required ? " *" : "";
				const options =
					question.options.length === 0
						? ""
						: `\n  ${question.options.map((option, index) => `${index + 1}. ${option}`).join("\n  ")}`;

				const hint =
					question.placeholder === undefined
						? ""
						: ` (${question.placeholder})`;
				const raw = (
					await rl.question(`${question.label}${suffix}${hint}${options}\n> `)
				).trim();

				if (raw.length === 0) {
					if (question.default !== undefined)
						answers[question.id] = question.default;
					continue;
				}

				// Single choice also accepts a typed index.
				const index = Number(raw) - 1;
				answers[question.id] =
					question.options.length > 0 &&
					Number.isInteger(index) &&
					question.options[index] !== undefined
						? (question.options[index] as string)
						: raw;
			}
		} finally {
			rl.close();
		}

		return answers;
	};
}
