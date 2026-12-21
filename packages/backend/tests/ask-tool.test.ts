import { describe, expect, it } from "bun:test";
import { createAskTool } from "../src/core/agents/ask-tool.ts";
import type { Ask, QuestionForm } from "../src/core/run/questions.ts";

const FORM = {
	id: "scope",
	title: "确认范围",
	questions: [
		{
			id: "modules",
			label: "需要哪些模块？",
			type: "multi" as const,
			options: ["表单", "图表"],
			required: true,
		},
	],
};

function run(tool: ReturnType<typeof createAskTool>, input: unknown) {
	return tool.execute("call-1", input as never, undefined, undefined, {
		cwd: process.cwd(),
	} as never);
}

describe("ask tool", () => {
	it("pauses for an answer and hands it back as the tool result", async () => {
		const seen: QuestionForm[] = [];
		const ask: Ask = async (form) => {
			seen.push(form);
			return { modules: "表单、图表" };
		};
		const result = await run(createAskTool(ask), FORM);
		expect(seen).toHaveLength(1);
		expect(seen[0]?.id).toBe("scope");
		expect(seen[0]?.questions[0]?.options).toEqual(["表单", "图表"]);
		expect(result.content[0]).toMatchObject({
			type: "text",
			text: "以下是用户对提问的回答：\n- 需要哪些模块？ → 表单、图表",
		});
	});

	it("tells the model to continue when nobody answered", async () => {
		const result = await run(
			createAskTool(async () => undefined),
			FORM,
		);
		expect(result.content[0]).toMatchObject({
			text: expect.stringContaining("用户没有回答"),
		});
	});

	it("refuses a form without questions", async () => {
		const ask: Ask = async () => ({});
		await expect(
			run(createAskTool(ask), {
				id: "scope",
				title: "确认范围",
				questions: [],
			}),
		).rejects.toThrowError(/至少需要一个 question/);
	});

	it("refuses a question without a label", async () => {
		const ask: Ask = async () => ({});
		await expect(
			run(createAskTool(ask), {
				id: "scope",
				title: "确认范围",
				questions: [{ id: "modules" }],
			}),
		).rejects.toThrowError(/questions\[0\]\.label 不能为空/);
	});
});
