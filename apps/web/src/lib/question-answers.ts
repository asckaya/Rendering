/** Keep selected choices and free-form additions together in each question's answer. */
export function combineQuestionAnswers(
  questions: readonly { id: string; type: string; options: readonly string[] }[],
  answers: Readonly<Record<string, string>>,
  additions: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    questions.map((question) => [
      question.id,
      [
        answers[question.id]?.trim(),
        question.type !== 'text' || question.options.length > 0
          ? additions[question.id]?.trim()
          : '',
      ]
        .filter(Boolean)
        .join('\n'),
    ]),
  );
}
