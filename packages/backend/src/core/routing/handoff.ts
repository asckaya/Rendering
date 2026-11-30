import { createJiraIssue } from "../integrations/jira.ts";
import { postWebhook } from "../integrations/muc.ts";
import type { Artifact } from "../run/artifacts.ts";
import type {
	DemandFacts,
	DemandRoute,
	RoutingIntegrations,
} from "./demand-routing.ts";

/**
 * Hand-off to a human team.
 *
 * A manual route is not a failed run: it produces a real transfer note, a machine-readable record
 * and — only when an integration is configured — a real ticket and a real reminder. Anything not
 * configured is reported as not configured, never as sent.
 */
interface NotifyResult {
	readonly channel: "jira" | "muc" | "email";
	readonly status: "sent" | "skipped" | "failed";
	readonly detail: string;
	readonly key?: string;
	readonly url?: string;
}

export interface HandoffRecord {
	readonly createdAt: string;
	readonly project: string;
	readonly rule: string;
	readonly department: string;
	readonly assignee: string;
	readonly slaHours?: number;
	readonly reason: string;
	readonly evidence: readonly string[];
	readonly policySource: string;
	readonly request: string;
	readonly notifications: readonly NotifyResult[];
}

export interface HandoffInput {
	readonly project: string;
	readonly facts: DemandFacts;
	readonly route: DemandRoute;
	readonly integrations: RoutingIntegrations;
	readonly createdAt?: string;
}

function summaryOf(route: DemandRoute, facts: DemandFacts): string {
	const rule = route.rule;
	return rule === undefined
		? `UX 数字员工转派：${facts.input.slice(0, 60)}`
		: `[${rule.title}] ${facts.input.slice(0, 60)}`;
}

function bodyOf(input: HandoffInput): string {
	const { route, facts } = input;
	const rule = route.rule;
	const lines = [
		`需求：${facts.input}`,
		"",
		`判定：转人工（${route.reason}）`,
		`命中依据：${route.evidence.join("、") || "—"}`,
		`规则来源：${route.policySource}`,
		"",
		`处理部门：${rule?.department ?? "未指定"}`,
		`处理人：${rule?.assignee ?? "未指定"}`,
		...(rule?.slaHours === undefined
			? []
			: [`期望响应：${rule.slaHours} 小时`]),
		"",
		`任务类型：${facts.kind}`,
		`项目：${facts.project}`,
		`交付目标：${facts.target}`,
	];
	return lines.join("\n");
}

export function handoffMarkdown(input: HandoffInput): string {
	const { route, integrations } = input;
	const notes: string[] = [];

	if (integrations.jira === undefined)
		notes.push(
			"Jira 未配置：需要人工在 Jira 建单（策略文件里填 host / projectKey / 认证环境变量）。",
		);
	if (integrations.muc === undefined)
		notes.push(
			"MUC 未配置：需要人工在群里 @ 处理人（策略文件里填 webhookUrl）。",
		);
	if (integrations.email === undefined)
		notes.push("收件邮箱未配置：转派单没有生成 .eml 草稿。");

	return [
		"# 需求转派单",
		"",
		bodyOf(input),
		"",
		"## 下一步",
		"",
		...(route.rule === undefined
			? ["1. 由设计中心人工确认归属。"]
			: [
					`1. ${route.rule.department}「${route.rule.assignee}」接单。`,
					`2. 确认是否需要补充材料：${route.rule.why}`,
				]),
		"3. 处理完成后回到本平台重新发起，或在任务里注明人工结论。",
		"",
		...(notes.length === 0
			? ["## 对接状态", "", "已配置的对接通道见 handoff.json。"]
			: ["## 未完成的对接", "", ...notes.map((note) => `- ${note}`)]),
		"",
	].join("\n");
}

/** RFC 5322 draft: openable in any mail client, no SMTP server required. */
function handoffEmail(
	input: HandoffInput,
	from: string,
	to: readonly string[],
): string {
	const subject = Buffer.from(
		summaryOf(input.route, input.facts),
		"utf8",
	).toString("base64");
	const body = Buffer.from(
		`${handoffMarkdown(input)}\n--\n由 UX 数字员工生成；未配置发信服务，请人工确认后发送。\n`,
		"utf8",
	).toString("base64");

	return [
		`From: ${from}`,
		`To: ${to.join(", ")}`,
		`Subject: =?UTF-8?B?${subject}?=`,
		`Date: ${new Date(input.createdAt ?? Date.now()).toUTCString()}`,
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: base64",
		"",
		body,
		"",
	].join("\r\n");
}

/**
 * Run the configured notifications, then build the delivery.
 *
 * `fetchImpl` and the Jira loader are injectable so the path can be tested without a real
 * Jira instance or a real MUC endpoint.
 */
export async function deliverHandoff(
	input: HandoffInput,
	deps: {
		readonly fetchImpl?: typeof fetch;
		readonly createJira?: typeof createJiraIssue;
	} = {},
): Promise<{ artifacts: readonly Artifact[]; record: HandoffRecord }> {
	const createdAt = input.createdAt ?? new Date().toISOString();
	const resolved: HandoffInput = { ...input, createdAt };
	const notifications: NotifyResult[] = [];
	const integrations = input.integrations;
	const project = input.project;

	if (integrations.jira === undefined) {
		notifications.push({
			channel: "jira",
			status: "skipped",
			detail: "未配置 Jira（host / projectKey / 认证环境变量）",
		});
	} else {
		try {
			const created = await (deps.createJira ?? createJiraIssue)(
				integrations.jira,
				{
					summary: summaryOf(input.route, input.facts),
					description: bodyOf(resolved),
				},
			);
			notifications.push({
				channel: "jira",
				status: "sent",
				detail: `已创建 ${created.key}`,
				key: created.key,
				url: created.url,
			});
		} catch (error) {
			notifications.push({
				channel: "jira",
				status: "failed",
				detail: error instanceof Error ? error.message : String(error),
			});
		}
	}

	if (integrations.muc === undefined) {
		notifications.push({
			channel: "muc",
			status: "skipped",
			detail: "未配置 MUC webhook",
		});
	} else {
		try {
			const posted = await postWebhook(
				{
					url: integrations.muc.webhookUrl,
					tokenEnv: integrations.muc.tokenEnv,
				},
				{
					title: "UX 数字员工需求转派",
					text: bodyOf(resolved),
					department: input.route.rule?.department ?? "",
					assignee: input.route.rule?.assignee ?? "",
				},
				deps.fetchImpl,
			);
			notifications.push({
				channel: "muc",
				status: "sent",
				detail: posted.detail,
			});
		} catch (error) {
			notifications.push({
				channel: "muc",
				status: "failed",
				detail: error instanceof Error ? error.message : String(error),
			});
		}
	}

	notifications.push(
		integrations.email === undefined
			? {
					channel: "email",
					status: "skipped",
					detail: "未配置收件邮箱，未生成 .eml 草稿",
				}
			: {
					channel: "email",
					status: "skipped",
					detail: "已生成 .eml 草稿；本平台不发信，需人工确认后发送",
				},
	);

	const record: HandoffRecord = {
		createdAt: resolved.createdAt ?? createdAt,
		project,
		rule: input.route.rule?.id ?? "unmatched",
		department: input.route.rule?.department ?? "未指定",
		assignee: input.route.rule?.assignee ?? "未指定",
		...(input.route.rule?.slaHours === undefined
			? {}
			: { slaHours: input.route.rule.slaHours }),
		reason: input.route.reason,
		evidence: input.route.evidence,
		policySource: input.route.policySource,
		request: input.facts.input,
		notifications,
	};

	return {
		record,
		artifacts: [
			{
				name: "handoff.md",
				kind: "markdown",
				contents: handoffMarkdown(resolved),
			},
			{
				name: "handoff.json",
				kind: "json",
				contents: `${JSON.stringify(record, null, 2)}\n`,
			},
			...(integrations.email === undefined
				? []
				: [
						{
							name: "handoff.eml",
							kind: "markdown" as const,
							contents: handoffEmail(
								resolved,
								integrations.email.from,
								integrations.email.to,
							),
						},
					]),
		],
	};
}
