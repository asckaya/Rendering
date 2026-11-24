import type { AgentRequest } from "../../core/agents/agent-runtime";
import type { Tokens } from "../../core/design/design-tokens";
import { entryOf, type Target } from "../../core/design/target";
import {
	type Check,
	type Finding,
	mergeFindings,
	runChecks,
} from "../../core/run/checks";
import { appendNote, isStuck, updateTask } from "../../core/run/ledger";
import { buildReport } from "../../core/run/report";
import type { StepContext } from "../../core/run/workflow-step";
import { FILES, writeFindings } from "../../core/run/workspace-files";
import { consume, WRITE_TOOLS } from "./agent";
import { composePage } from "./compose";
import { pointerPrompt } from "./design-source";
import type { PageWorkflowOptions } from "./options";
import { ExpertConfigurationError, type RoleRequests } from "./role-requests";
import type { PageState } from "./state";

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
			agents,
			runBrowser,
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
	agents: RoleRequests,
	runBrowser: (
		state: PageState,
		workspace: string,
	) => Promise<readonly Finding[]>,
): Promise<void> {
	let previousIssues: readonly string[] = [];

	for (let round = 1; round <= maxRounds; round += 1) {
		ctx.signal.throwIfAborted();
		const failing = ctx.state.findings.filter(
			(finding) => finding.level !== "pass",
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
		for (const [owner, findings] of byOwner) {
			const request: AgentRequest = {
				role: owner,
				cwd: ctx.workspace,
				prompt: pointerPrompt({
					role: "修复专家",
					read: [FILES.brief, FILES.findings, FILES.design],
					// Static pages edit artifact files; React/Vue edit sources and the build produces the artifact.
					write: [entryOf(target) ?? "src/"],
					extra: [
						`你只负责修这些问题：${findings.map((finding) => finding.message).join("；")}`,
						// A repair round that only inspects leaves the page exactly as it was.
						"动手顺序：先改（write/edit）再验；这一轮不要只做检查，检查完不落盘等于没做。",
					],
				}),
				tools: WRITE_TOOLS,
			};

			const text = await consume(ctx.runtime, request, ctx.emit, ctx.signal);
			ctx.state.experts[owner] = text;
			await appendNote(ctx.workspace, owner, text.slice(0, 120) || "已返工");
		}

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
		ctx.state.report = buildReport(ctx.state.findings);

		const stillFailing = ctx.state.findings.filter(
			(finding) => finding.level !== "pass",
		);

		for (const [owner, findings] of byOwner) {
			ctx.state.conflicts.push({
				round,
				owner,
				issues: findings.map((finding) => finding.message),
				resolution: stillFailing.length === 0 ? "fixed" : "still-failing",
			});
		}

		if (ctx.state.report.ok) return;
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
