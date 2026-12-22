import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentRequest } from "../../core/agents/agent-runtime.ts";
import type { Tokens } from "../../core/design/design-tokens.ts";
import { entryOf, type Target } from "../../core/design/target.ts";
import { run } from "../../core/infra/exec.ts";
import {
	type Check,
	type Finding,
	mergeFindings,
	runChecks,
} from "../../core/run/checks.ts";
import { appendNote, isStuck, updateTask } from "../../core/run/ledger.ts";
import { buildReport } from "../../core/run/report.ts";
import type { StepContext } from "../../core/run/workflow-step.ts";
import { FILES, writeFindings } from "../../core/run/workspace-files.ts";
import { BROWSER_TOOLS, consume } from "./agent.ts";
import { composePage } from "./compose.ts";
import { isUsableDocument } from "./design-document.ts";
import { pointerPrompt } from "./design-source.ts";
import type { PageWorkflowOptions } from "./options.ts";
import { repairFingerprint } from "./repair-fingerprint.ts";
import {
	ExpertConfigurationError,
	type RoleRequests,
} from "./role-requests.ts";
import type { PageState } from "./state.ts";

/**
 * Repair from check findings.
 *
 * Three guards; missing one either burns budget or ships garbage:
 * 1. dispatch by owner — whoever owns a finding fixes it, without redoing everything
 * 2. no-progress guard — stop when the same findings survive two rounds
 * 3. re-check and rewrite the ledger in finally — the ledger is the final truth
 */
export async function refine(
	ctx: StepContext<PageState>,
	options: PageWorkflowOptions,
	checks: readonly Check<PageState>[],
	tokens: Tokens,
	target: Target,
	agents: RoleRequests,
	runBrowser: (
		state: PageState,
		workspace: string,
	) => Promise<readonly Finding[]>,
	reviewAgain?:
		| ((targets: readonly Finding[]) => Promise<readonly Finding[]>)
		| undefined,
): Promise<void> {
	const maxRounds = options.maxRepairRounds ?? 2;
	let interrupted: Finding | undefined;

	try {
		await refineRounds(
			ctx,
			checks,
			tokens,
			target,
			maxRounds,
			!!options.continuationSource &&
				ctx.state.route?.mode !== "create" &&
				!ctx.state.manualRepair,
			agents,
			runBrowser,
			reviewAgain,
		);
	} catch (error) {
		if (ctx.signal.aborted || error instanceof ExpertConfigurationError)
			throw error;
		// Repair is best effort: even on failure, ship what exists and record it honestly.
		const message = error instanceof Error ? error.message : String(error);
		interrupted = {
			check: "返工已完成",
			level: "warn",
			message: "返工中断，交付的是上一轮结果",
			evidence: message.slice(0, 200),
		};
	} finally {
		// Repair changed artifacts: the check verdicts must be re-aligned at the end. Findings that
		// came from an agent (review, critique) are kept — nobody re-asked that expert after the
		// repair, so dropping them would report "fixed" without evidence.
		const fresh = [
			...(await runChecks(checks, ctx.state)),
			...(interrupted ? [interrupted] : []),
		];
		ctx.state.findings = mergeFindings(
			ctx.state.findings,
			fresh,
			fresh.map((finding) => finding.check),
		);
		ctx.state.report = buildReport(ctx.state.findings);

		await updateTask(ctx.workspace, agents.designer, {
			passes: ctx.state.report.ok,
			status: ctx.state.report.ok ? "done" : "failed",
			artifacts:
				ctx.state.experts.built === undefined ? [] : [ctx.state.experts.built],
			result: `通过 ${ctx.state.report.summary.pass} · 待确认 ${ctx.state.report.summary.warn} · 未通过 ${ctx.state.report.summary.fail}`,
		});
	}
}

async function refineRounds(
	ctx: StepContext<PageState>,
	checks: readonly Check<PageState>[],
	tokens: Tokens,
	target: Target,
	maxRounds: number,
	targetedModification: boolean,
	agents: RoleRequests,
	runBrowser: (
		state: PageState,
		workspace: string,
	) => Promise<readonly Finding[]>,
	reviewAgain?:
		| ((targets: readonly Finding[]) => Promise<readonly Finding[]>)
		| undefined,
): Promise<void> {
	let previousIssues: readonly string[] = [];

	for (let round = 1; round <= maxRounds; round += 1) {
		ctx.signal.throwIfAborted();
		const failing = ctx.state.findings.filter(
			(finding) =>
				finding.level !== "pass" &&
				!finding.requiresHuman &&
				(!targetedModification || finding.level === "fail"),
		);
		if (failing.length === 0) return;

		ctx.emit({ type: "agent:delta", text: `\n[返工 ${round}/${maxRounds}]\n` });

		// No-progress guard: stop spending budget when the finding set did not change.
		const currentIssues = failing.map((finding) => finding.message);
		if (isStuck(previousIssues, currentIssues)) {
			ctx.state.conflicts.push({
				round,
				owner: "orchestrator",
				issues: currentIssues,
				resolution: "aborted",
			});
			await appendNote(
				ctx.workspace,
				"orchestrator",
				`第 ${round} 轮问题无变化，停止返工`,
			);
			return;
		}
		previousIssues = currentIssues;

		const beforeRepair = await repairFingerprint(ctx.workspace, !!target.build);
		const byOwner = groupByOwner(failing, agents);

		// Write "who fixes what" to one file before repairing in parallel:
		// concurrent writes to the same path overwrite each other and experts read someone else's items.
		const ownerIssues: Record<string, string[]> = {};
		for (const [owner, findings] of byOwner) {
			ownerIssues[owner] = findings.map((finding) => finding.message);
		}
		await writeFindings(
			ctx.workspace,
			[...byOwner.values()].flat().map((finding) => ({
				check: finding.check,
				level: finding.level,
				message: finding.message,
				...(finding.evidence === undefined
					? {}
					: { evidence: finding.evidence }),
			})),
			ownerIssues,
		);

		// Repairs target the same source files, so expert edits must not race.
		let designChanged = false;
		const designOwner = (owner: string) =>
			owner === agents.ux || owner === agents.ui;
		const ownersInOrder = [...byOwner].sort(
			([left], [right]) =>
				Number(designOwner(right)) - Number(designOwner(left)),
		);
		for (const [owner, findings] of ownersInOrder) {
			// Apply design and implementation findings together in one developer call below.
			if (owner === agents.designer && designChanged) continue;
			const designFile =
				owner === agents.ux
					? "design/ux.md"
					: owner === agents.ui
						? "design/ui.md"
						: undefined;
			const previousDocument =
				designFile && existsSync(join(ctx.workspace, designFile))
					? await readFile(join(ctx.workspace, designFile), "utf8")
					: undefined;
			const request: AgentRequest = {
				role: owner,
				cwd: ctx.workspace,
				prompt: pointerPrompt({
					role: "修复专家",
					read: [FILES.brief, FILES.findings, FILES.design],
					// Static pages edit artifact files; React/Vue edit sources and the build produces the artifact.
					write: [designFile ?? entryOf(target) ?? "src/"],
					extra: [
						`你只负责修这些问题：${findings.map((finding) => finding.message).join("；")}`,
						// A repair round that only inspects leaves the page exactly as it was.
						"动手顺序：先改（write/edit）再验；这一轮不要只做检查，检查完不落盘等于没做。",
					],
				}),
				tools: BROWSER_TOOLS,
			};

			const text = await consume(ctx.runtime, request, ctx.emit, ctx.signal, {
				allowEmpty: true,
			});
			let document = text;
			if (designFile) {
				const written = existsSync(join(ctx.workspace, designFile))
					? await readFile(join(ctx.workspace, designFile), "utf8")
					: undefined;
				if (
					written !== previousDocument &&
					written !== undefined &&
					isUsableDocument(written)
				)
					document = written;
				else {
					if (!isUsableDocument(text))
						throw new Error(
							`专家 ${owner} 未提供有效修订文档，保留已有设计文件`,
						);
					await mkdir(join(ctx.workspace, "design"), { recursive: true });
					await writeFile(join(ctx.workspace, designFile), text);
				}
				designChanged ||= document !== previousDocument;
			}
			ctx.state.experts[owner] = document;
			await appendNote(ctx.workspace, owner, text.slice(0, 120) || "已返工");
		}

		if (designChanged) {
			await consume(
				ctx.runtime,
				{
					role: agents.designer,
					cwd: ctx.workspace,
					tools: BROWSER_TOOLS,
					prompt: pointerPrompt({
						role: "落实设计修复",
						read: [FILES.brief, FILES.findings, "design/ux.md", "design/ui.md"],
						write: [entryOf(target) ?? "src/"],
						extra: [
							"按已修订的设计文档，落实本轮列出的具体问题；保留未受影响模块、数据和交互。不要重做整页。",
							`同时处理实现负责的问题：${(byOwner.get(agents.designer) ?? []).map((finding) => finding.message).join("；") || "无额外实现问题"}`,
						],
					}),
				},
				ctx.emit,
				ctx.signal,
				{ allowEmpty: true },
			);
		}
		if (
			beforeRepair === ctx.state.checkedSourceFingerprint &&
			beforeRepair === (await repairFingerprint(ctx.workspace, !!target.build))
		) {
			for (const [owner, findings] of byOwner)
				ctx.state.conflicts.push({
					round,
					owner,
					issues: findings.map((f) => f.message),
					resolution: "aborted",
				});
			const reason =
				"本轮未产生页面、源码或资源改动，保留上次检查结果，停止重复返工与复核。";
			await appendNote(ctx.workspace, "orchestrator", reason);
			ctx.emit({ type: "agent:delta", text: `\n${reason}\n` });
			return;
		}
		if (target.build)
			await run(target.build, {
				cwd: ctx.workspace,
				signal: ctx.signal,
				timeoutMs: 300000,
			});
		ctx.signal.throwIfAborted();
		await composePage(
			ctx.state,
			ctx.workspace,
			tokens,
			target,
			agents.designer,
		);
		const browserFindings = await runBrowser(ctx.state, ctx.workspace);

		const fresh = [...(await runChecks(checks, ctx.state)), ...browserFindings];
		ctx.state.findings = mergeFindings(
			ctx.state.findings,
			fresh,
			fresh.map((finding) => finding.check),
		);
		if (reviewAgain) {
			const sources = new Set(
				failing
					.filter(
						(f) => f.check.startsWith("专家复核") || f.check.startsWith("评审"),
					)
					.map((f) => f.check),
			);
			if (sources.size) {
				const refreshed = await reviewAgain(failing);
				ctx.state.findings = [
					...ctx.state.findings.filter(
						(f) => !sources.has(f.check) || f.requiresHuman,
					),
					...refreshed,
				];
			}
		}
		ctx.state.report = buildReport(ctx.state.findings);
		ctx.state.checkedSourceFingerprint = await repairFingerprint(
			ctx.workspace,
			!!target.build,
		);

		const stillFailing = groupByOwner(
			ctx.state.findings.filter(
				(finding) => finding.level !== "pass" && !finding.requiresHuman,
			),
			agents,
		);

		for (const [owner, findings] of byOwner) {
			ctx.state.conflicts.push({
				round,
				owner,
				issues: findings.map((finding) => finding.message),
				resolution: stillFailing.has(owner) ? "still-failing" : "fixed",
			});
		}

		if (ctx.state.findings.every((finding) => finding.level === "pass")) return;
	}
}

/**
 * Group by owner: each finding declares who should fix it.
 *
 * Findings without an owner (browser checks, for example) go to the implementation expert who wrote the page.
 */
function groupByOwner(
	findings: readonly Finding[],
	agents: RoleRequests,
): Map<string, Finding[]> {
	const grouped = new Map<string, Finding[]>();

	for (const finding of findings) {
		const owner = agents.repairRole(finding.owner);
		grouped.set(owner, [...(grouped.get(owner) ?? []), finding]);
	}

	return grouped;
}
