import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	createJiraIssue,
	type JiraConfig,
} from "../src/core/integrations/jira.ts";
import {
	loadRoutingPolicy,
	type RoutingPolicy,
	routeDemand,
} from "../src/core/routing/demand-routing.ts";
import {
	deliverHandoff,
	handoffMarkdown,
} from "../src/core/routing/handoff.ts";
import { parseSkill } from "../src/core/skills/skill-registry.ts";
import { planSkills } from "../src/workflows/page/prompts.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

const ROOT = workspaceRoot();
const dirs: string[] = [];

async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "rendering-routing-"));
	dirs.push(dir);
	return dir;
}

afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

const facts = {
	input: "下个版本要上线航班查询页，先出一版",
	kind: "page",
	project: "flight",
	target: "static-html",
};

const policy: RoutingPolicy = {
	version: 1,
	source: "测试策略",
	default: "auto",
	integrations: {},
	rules: [
		{
			id: "production-change",
			title: "生产变更",
			department: "UX 设计中心",
			assignee: "待指派",
			why: "涉及生产变更",
			when: { any: ["上线", "发布"] },
		},
	],
};

describe("demand routing", () => {
	it("a matching rule hands the request to a human with evidence", () => {
		const route = routeDemand(facts, policy);
		expect(route.route).toBe("manual");
		expect(route.rule?.department).toBe("UX 设计中心");
		expect(route.evidence).toContain("上线");
	});

	it("the bundled policy keeps a budget page automatic while real quota applications still require handoff", async () => {
		const bundled = await loadRoutingPolicy(join(ROOT, "config/policies"));
		expect(bundled).toBeDefined();
		expect(
			routeDemand(
				{
					...facts,
					input: "生成预算收支管理页面，包含预算、额度字段和图表，使用模拟数据",
				},
				bundled,
			).route,
		).toBe("auto");
		expect(
			routeDemand({ ...facts, input: "请帮我申请额度" }, bundled).rule?.id,
		).toBe("quota");
		expect(
			routeDemand({ ...facts, input: "安排外包排期" }, bundled).rule?.id,
		).toBe("quota");
	});

	it("no match keeps the default and says so", () => {
		const route = routeDemand({ ...facts, input: "帮我画一个值机页" }, policy);
		expect(route.route).toBe("auto");
		expect(route.reason).toContain("未命中");
	});

	it("kind filters only the rules that ask for it", () => {
		const baseRule = policy.rules[0];
		expect(baseRule).toBeDefined();
		if (baseRule === undefined) return;
		const scoped: RoutingPolicy = {
			...policy,
			rules: [{ ...baseRule, when: { kinds: ["research"] } }],
		};
		expect(routeDemand(facts, scoped).route).toBe("auto");
		expect(routeDemand({ ...facts, kind: "research" }, scoped).route).toBe(
			"manual",
		);
	});

	it("no policy means automatic, and says it is unconfigured", () => {
		const route = routeDemand(facts, undefined);
		expect(route.route).toBe("auto");
		expect(route.policySource).toContain("未配置");
	});

	it("the shipped policy routes production and brand-authorisation requests", async () => {
		const shipped = await loadRoutingPolicy(join(ROOT, "config/policies"));
		expect(shipped?.rules.length).toBeGreaterThan(0);
		expect(
			routeDemand({ ...facts, input: "把寰燕 IP 放进登录页" }, shipped).route,
		).toBe("manual");
		expect(
			routeDemand({ ...facts, input: "出一版航班列表页" }, shipped).route,
		).toBe("auto");
	});

	it("a rule without any condition is rejected at load time", async () => {
		const dir = await tempDir();
		const { writeFile } = await import("node:fs/promises");
		await writeFile(
			join(dir, "demand-routing.yaml"),
			[
				"version: 1",
				"source: test",
				"rules:",
				"  - id: broken",
				"    title: 无条件",
				"    department: A",
				"    assignee: B",
				"    why: C",
				"    when: {}",
			].join("\n"),
		);
		await expect(loadRoutingPolicy(dir)).rejects.toThrow(/没有条件/u);
	});
});

describe("hand-off", () => {
	it("an unconfigured deployment gets a real note, not a fake ticket", async () => {
		const route = routeDemand(facts, policy);
		const { artifacts, record } = await deliverHandoff({
			project: "flight",
			facts,
			route,
			integrations: {},
			createdAt: "2026-01-01T00:00:00.000Z",
		});

		expect(artifacts.map((artifact) => artifact.name)).toEqual([
			"handoff.md",
			"handoff.json",
		]);
		expect(
			record.notifications.every((item) => item.status === "skipped"),
		).toBe(true);
		expect(record.department).toBe("UX 设计中心");
	});

	it("a configured email produces an openable .eml draft", async () => {
		const route = routeDemand(facts, policy);
		const { artifacts } = await deliverHandoff({
			project: "flight",
			facts,
			route,
			integrations: {
				email: { from: "ux@example.com", to: ["team@example.com"] },
			},
		});
		const eml = artifacts.find((artifact) => artifact.name === "handoff.eml");
		expect(typeof eml?.contents).toBe("string");
		expect(String(eml?.contents)).toContain("To: team@example.com");
		expect(String(eml?.contents)).toContain("MIME-Version: 1.0");
	});

	it("a Jira failure is reported as failed, never as created", async () => {
		const route = routeDemand(facts, policy);
		const { record } = await deliverHandoff(
			{
				project: "flight",
				facts,
				route,
				integrations: {
					jira: {
						host: "https://jira.example.com",
						deployment: "server",
						projectKey: "UX",
						issueType: "任务",
						labels: [],
						auth: { type: "bearer", tokenEnv: "JIRA_TOKEN" },
					},
				},
			},
			{
				createJira: async () => {
					throw new Error("401 Unauthorized");
				},
			},
		);
		const jira = record.notifications.find((item) => item.channel === "jira");
		expect(jira?.status).toBe("failed");
		expect(jira?.detail).toContain("401");
	});

	it("a configured MUC webhook is posted with its bearer token", async () => {
		const received: string[] = [];
		const server = createServer((request, response) => {
			received.push(String(request.headers.authorization));
			response.writeHead(204).end();
		});
		await new Promise<void>((resolve) =>
			server.listen(0, "127.0.0.1", resolve),
		);
		const address = server.address();
		const port =
			typeof address === "object" && address !== null ? address.port : 0;
		process.env.MUC_TEST_TOKEN = "secret";

		try {
			const { record } = await deliverHandoff({
				project: "flight",
				facts,
				route: routeDemand(facts, policy),
				integrations: {
					muc: {
						webhookUrl: `http://127.0.0.1:${port}/hook`,
						tokenEnv: "MUC_TEST_TOKEN",
					},
				},
			});
			expect(
				record.notifications.find((item) => item.channel === "muc")?.status,
			).toBe("sent");
			expect(received).toEqual(["Bearer secret"]);
		} finally {
			delete process.env.MUC_TEST_TOKEN;
			await new Promise<void>((resolve, reject) =>
				server.close((error) => (error ? reject(error) : resolve())),
			);
		}
	});

	it("the markdown names what is still missing", () => {
		const text = handoffMarkdown({
			project: "flight",
			facts,
			route: routeDemand(facts, policy),
			integrations: {},
		});
		expect(text).toContain("Jira 未配置");
		expect(text).toContain("MUC 未配置");
		expect(text).toContain("UX 设计中心");
	});
});

describe("jira adapter", () => {
	const config: JiraConfig = {
		host: "https://jira.example.com/",
		deployment: "server",
		projectKey: "UX",
		issueType: "任务",
		labels: ["ux"],
		auth: { type: "bearer", tokenEnv: "JIRA_TEST" },
	};

	it("maps the issue fields and returns a browse url", async () => {
		const calls: Record<string, unknown>[] = [];
		const created = await createJiraIssue(
			config,
			{ summary: "转派单", description: "需求正文" },
			async () => ({
				issues: {
					async createIssue(args) {
						calls.push(args.fields);
						return { key: "UX-42" };
					},
				},
			}),
		);
		expect(calls[0]?.project).toEqual({ key: "UX" });
		expect(calls[0]?.labels).toEqual(["ux"]);
		expect(created.url).toBe("https://jira.example.com/browse/UX-42");
	});
});

describe("skill selection", () => {
	const parse = (name: string, description: string) =>
		parseSkill(
			`---\nname: ${name}\ndescription: ${description}\n---\nbody`,
			`/tmp/${name}`,
		);

	it("keeps names that exist and reports the ones that do not", () => {
		const catalog = [
			parse("mu-it-spec", "IT 规范检查"),
			parse("layout-grid", "栅格"),
		];
		const plan = planSkills(
			{ ui: ["mu-it-spec", "ghost"], implement: ["mu-it-spec"] },
			catalog,
			"页面设计",
		);
		expect(plan.byStage.ui).toEqual(["mu-it-spec"]);
		expect(plan.byStage.implement).toEqual(["mu-it-spec"]);
		expect(plan.dropped.join(" ")).toContain("ghost");
		expect(plan.catalogSize).toBe(2);
	});

	it("caps a stage and ignores unknown stages", () => {
		const catalog = [
			parse("a", "a"),
			parse("b", "b"),
			parse("c", "c"),
			parse("d", "d"),
		];
		const plan = planSkills(
			{ ui: ["a", "b", "c", "d"], nope: ["a"] },
			catalog,
			"x",
		);
		expect(plan.byStage.ui).toHaveLength(3);
		expect(plan.dropped.join(" ")).toContain("未知阶段");
	});
});
