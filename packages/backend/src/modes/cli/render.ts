import pc from "picocolors";
import type { RenderingEvent } from "../../core/run/event-bus.ts";
import type { Report } from "../../core/run/report.ts";

/** Draw the event stream into terminal output. Plain on purpose, so it is obvious what is happening. */
export function renderEvent(
	event: RenderingEvent,
	verbose: boolean,
	buffer: { text: string },
): void {
	switch (event.type) {
		case "run:start":
			buffer.text = "";
			console.log(
				`${pc.dim("▸")} ${pc.bold(event.workflow)} ${pc.dim("·")} ${event.input}`,
			);
			return;

		case "step:start":
			buffer.text = "";
			console.log(`  ${pc.dim("│")} ${pc.cyan(event.title)}`);
			return;

		case "agent:delta":
			if (verbose) process.stdout.write(pc.dim(event.text));
			else buffer.text += event.text;
			return;

		case "step:done":
			if (!verbose && buffer.text.trim().length > 0) {
				console.log(`  ${pc.dim("│")} ${pc.dim(`↳ ${preview(buffer.text)}`)}`);
			}
			console.log(`  ${pc.green("✓")} ${pc.dim(`${event.ms}ms`)}`);
			return;

		case "step:skip":
			console.log(`  ${pc.yellow("−")} ${pc.dim(event.reason)}`);
			return;

		case "run:queued":
			console.log(
				`${pc.yellow("排队中")} ${pc.dim(`第 ${event.position} 位 · ${event.project}`)}`,
			);
			return;

		case "question:asked":
			console.log(`${pc.yellow("需要你回答")} ${event.title}`);
			for (const question of event.questions) {
				const options =
					question.options.length === 0
						? ""
						: ` → ${question.options.join(" / ")}`;
				console.log(`  ${pc.dim("·")} ${question.label}${options}`);
			}
			return;

		case "question:answered":
			console.log(
				`${pc.green("已回答")} ${Object.keys(event.answers).length} 项`,
			);
			return;

		case "question:skipped":
			console.log(`${pc.dim("问题跳过")} ${pc.dim(event.reason)}`);
			return;

		case "run:fail":
			console.log(`${pc.red("运行失败")} ${event.error}`);
			return;

		case "run:cancelled":
			console.log(`${pc.dim("运行已停止")} ${event.reason}`);
			return;

		case "run:done":
			console.log(`${pc.green("完成")} ${pc.dim(`${event.ms}ms`)}`);
			return;

		default:
			return;
	}
}

export function printOutcome(outcome: {
	readonly id: string;
	readonly files: readonly string[];
	readonly provenance: Readonly<Record<string, string>>;
	readonly forbidden: readonly string[];
	readonly report: Report | undefined;
}): void {
	console.log();
	console.log(pc.dim("规则来源："));
	for (const [key, layer] of Object.entries(outcome.provenance)) {
		console.log(`  ${pc.dim("·")} ${key} ${pc.dim("←")} ${layer}`);
	}
	if (outcome.forbidden.length > 0) {
		console.log(
			`  ${pc.dim("·")} 禁止项 ${pc.yellow(outcome.forbidden.join(", "))}`,
		);
	}

	console.log();
	console.log(pc.bold("交付："));
	for (const file of outcome.files) console.log(`  ${pc.green("+")} ${file}`);

	if (outcome.report) {
		const { ok, summary } = outcome.report;
		const tone = ok ? pc.green : pc.yellow;
		console.log(
			`\n${tone(ok ? "可交付" : "需修改")} ${pc.dim(
				`通过 ${summary.pass} · 待确认 ${summary.warn} · 未通过 ${summary.fail}`,
			)}`,
		);
	}
}

function preview(text: string): string {
	const flat = text.replace(/\s+/gu, " ").trim();
	return flat.length > 72 ? `${flat.slice(0, 72)}…` : flat;
}
