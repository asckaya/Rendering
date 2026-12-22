import { afterEach, expect, it, vi } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentRuntime } from "../src/core/agents/agent-runtime.ts";
import { resolveRules } from "../src/core/config/rule-resolver.ts";
import { resolveTheme } from "../src/core/design/design-tokens.ts";
import { resolveTarget } from "../src/core/design/target.ts";
import type { Finding } from "../src/core/run/checks.ts";
import { openLedger } from "../src/core/run/ledger.ts";
import { createRunQuestions } from "../src/core/run/questions.ts";
import { refine } from "../src/workflows/page/refine.ts";
import { repairFingerprint } from "../src/workflows/page/repair-fingerprint.ts";
import { createRoleRequests } from "../src/workflows/page/role-requests.ts";
import { initialPageState } from "../src/workflows/page/state.ts";
import { TEST_EXPERTS } from "./fixtures/experts.ts";

const dirs: string[] = [];
afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((path) => rm(path, { recursive: true, force: true })),
	);
});
async function setup(runtime: AgentRuntime, findings: Finding[]) {
	const workspace = await mkdtemp(join(tmpdir(), "repair-efficiency-"));
	dirs.push(workspace);
	await mkdir(join(workspace, "dist"));
	await mkdir(join(workspace, "design"));
	const html =
		'<!doctype html><html><body><main data-ui-id="finance">预算与审批</main></body></html>';
	await writeFile(join(workspace, "dist/index.html"), html);
	await writeFile(
		join(workspace, "design/ui.md"),
		"# 视觉\n原有规范\n保留模块",
	);
	const options = {
		experts: TEST_EXPERTS.map((expert) => ({ ...expert, skills: [] })),
		skills: [],
		maxRepairRounds: 1,
	};
	const agents = createRoleRequests(options);
	await openLedger(workspace, {
		task: "预算与审批",
		plan: "定向修复",
		tasks: [agents.ux, agents.ui, agents.designer].map((id) => ({
			id,
			role: id,
			desc: id,
		})),
	});
	const state = initialPageState("预算与审批");
	state.html = html;
	state.findings = findings;
	state.checkedSourceFingerprint = await repairFingerprint(workspace, false);
	state.experts.built = "dist/index.html";
	const context = {
		questions: createRunQuestions(),
		input: state.input,
		state,
		workspace,
		runtime,
		rules: resolveRules([]),
		signal: new AbortController().signal,
		emit: () => {},
		publish: () => {},
	};
	return { context, options, agents, workspace };
}
it("does not rerun checks or a reviewer when the agent has not changed actual source", async () => {
	const env = await setup(
		{
			id: "no-change",
			async *run() {
				yield { type: "end", text: "已修好" };
			},
		},
		[
			{
				check: "专家复核",
				level: "fail",
				message: "按钮不工作",
				owner: "page-designer",
			},
		],
	);
	const browser = vi.fn(async () => []);
	const reviewer = vi.fn(async () => []);
	await refine(
		env.context,
		env.options,
		[],
		resolveTheme("brand-blue").tokens,
		resolveTarget("static-html"),
		env.agents,
		browser,
		reviewer,
	);
	expect(browser).not.toHaveBeenCalled();
	expect(reviewer).not.toHaveBeenCalled();
	expect(env.context.state.findings[0]?.level).toBe("fail");
	expect(env.context.state.conflicts[0]?.resolution).toBe("aborted");
});
it("keeps the written design document, reviews once and reports repair progress per owner", async () => {
	const targets: Finding[] = [
		{ check: "专家复核", level: "warn", message: "字体不统一", owner: "ui" },
		{
			check: "专家复核",
			level: "fail",
			message: "按钮不工作",
			owner: "page-designer",
		},
	];
	const document = "# 修订视觉\n本地字体\n原有模块继续保留";
	const calls: string[] = [];
	const env = await setup(
		{
			id: "writes-source",
			async *run(request) {
				if (!request.cwd) throw new Error("Missing workspace");
				calls.push(request.role);
				if (request.role === "ui")
					await writeFile(join(request.cwd, "design/ui.md"), document);
				else
					await writeFile(
						join(request.cwd, "dist/index.html"),
						'<!doctype html><html><body><main data-ui-id="finance">预算与审批，已修改</main></body></html>',
					);
				yield { type: "end", text: "文档已经写入" };
			},
		},
		targets,
	);
	const browser = vi.fn(async (): Promise<Finding[]> => []);
	const reviewer = vi.fn(
		async (given: readonly Finding[]): Promise<Finding[]> => {
			expect(given).toEqual(targets);
			return [targets[1]].filter((item): item is Finding => !!item);
		},
	);
	await refine(
		env.context,
		env.options,
		[],
		resolveTheme("brand-blue").tokens,
		resolveTarget("static-html"),
		env.agents,
		browser,
		reviewer,
	);
	expect(calls.filter((role) => role === "page-designer")).toHaveLength(1);
	expect(browser).toHaveBeenCalledTimes(1);
	expect(reviewer).toHaveBeenCalledTimes(1);
	expect(await readFile(join(env.workspace, "design/ui.md"), "utf8")).toBe(
		document,
	);
	expect(env.context.state.experts.ui).toBe(document);
	expect(
		env.context.state.conflicts.find((item) => item.owner === "ui")?.resolution,
	).toBe("fixed");
	expect(
		env.context.state.conflicts.find((item) => item.owner === "page-designer")
			?.resolution,
	).toBe("still-failing");
});
it("ignores collaboration edits but invalidates verification for asset changes", async () => {
	const env = await setup({ id: "unused", async *run() {} }, []);
	const before = await repairFingerprint(env.workspace, false);
	await writeFile(join(env.workspace, "design/ui.md"), "设计交接更新");
	await writeFile(join(env.workspace, "ledger/notes.md"), "协作记录更新");
	expect(await repairFingerprint(env.workspace, false)).toBe(before);
	await mkdir(join(env.workspace, "assets"));
	await writeFile(
		join(env.workspace, "assets/style.css"),
		"body{font-size:16px}",
	);
	expect(await repairFingerprint(env.workspace, false)).not.toBe(before);
});

it("rechecks changed source instead of reusing results from an older interrupted attempt", async () => {
	const env = await setup(
		{
			id: "no-further-change",
			async *run() {
				yield { type: "end", text: "" };
			},
		},
		[
			{
				check: "专家复核",
				level: "fail",
				message: "旧版本问题",
				owner: "page-designer",
			},
		],
	);
	await writeFile(
		join(env.workspace, "dist/index.html"),
		'<!doctype html><html><body><main data-ui-id="finance">中断前已改过的预算页</main></body></html>',
	);
	const browser = vi.fn(async (): Promise<Finding[]> => []);
	const reviewer = vi.fn(async (): Promise<Finding[]> => []);
	await refine(
		env.context,
		env.options,
		[],
		resolveTheme("brand-blue").tokens,
		resolveTarget("static-html"),
		env.agents,
		browser,
		reviewer,
	);
	expect(browser).toHaveBeenCalledTimes(1);
	expect(reviewer).toHaveBeenCalledTimes(1);
});
it.each(["warn", "fail"] as const)(
	"continuation keeps %s findings honest without automatically expanding cosmetic rework",
	async (level) => {
		let calls = 0;
		const finding: Finding = {
			check: "专家复核",
			level,
			message: "按钮样式",
			owner: "page-designer",
		};
		const env = await setup(
			{
				id: "controlled",
				async *run() {
					calls++;
					yield { type: "end", text: "无法修复，保留记录" };
				},
			},
			[finding],
		);
		env.context.state.route = {
			kind: "page",
			mode: "modify",
			stages: ["implement", "review", "refine"],
			reason: "局部修改",
			skills: {},
		};
		await refine(
			env.context,
			{ ...env.options, continuationSource: "original" },
			[],
			resolveTheme("brand-blue").tokens,
			resolveTarget("static-html"),
			env.agents,
			async () => [],
		);
		expect(calls).toBe(level === "warn" ? 0 : 1);
		expect(env.context.state.findings).toContainEqual(finding);
	},
);
