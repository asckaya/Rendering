import { readFile } from "node:fs/promises";
import { channel } from "../../utils/channel.ts";
import { stableJson } from "../infra/stable-json.ts";
import {
	ExternalServiceError,
	OutputBudgetError,
	RenderingError,
} from "../run/errors.ts";
import { normalizeUsage } from "../run/usage.ts";
import type {
	AgentEvent,
	AgentRequest,
	AgentRuntime,
} from "./agent-runtime.ts";
import { openBrowserPreview } from "./browser-mcp.ts";

import {
	createSessionFactory,
	type PiRuntimeOptions,
	READ_TOOLS,
} from "./pi-session.ts";
import {
	contentText,
	describeToolTarget,
	formatToolInput,
	formatToolResult,
} from "./pi-trace.ts";

export function createPiRuntime(options: PiRuntimeOptions = {}): AgentRuntime {
	const openSession = createSessionFactory(options);
	return {
		id: "pi",
		async *run(request: AgentRequest): AsyncIterable<AgentEvent> {
			await using browser = await openBrowserPreview(request);
			const {
				session,
				model: selectedModel,
				close,
			} = await openSession(request, browser);
			const stream = channel<AgentEvent>();
			let text = "";
			let finished = false;
			let aborting: Promise<void> | undefined;
			let stalled: RenderingError | undefined;
			const abort = () => {
				aborting ??= session.abort();
				stream.fail(
					request.signal?.reason ??
						stalled ??
						new DOMException("运行已取消", "AbortError"),
				);
				void aborting.catch((error: unknown) => stream.fail(error));
			};

			const observations = new Set([
				...READ_TOOLS,
				"format_html",
				"mcp__playwright__browser_snapshot",
				"mcp__playwright__browser_console_messages",
				"mcp__playwright__browser_network_requests",
			]);
			const pending = new Map<string, { args: unknown; startedAt: number }>();
			let lastObservation: bigint | undefined;
			let repeats = 0;
			// The provider's stop verdict decides whether a turn produced anything at all.
			let stopped: string | undefined;
			const unsubscribe = session.subscribe((event) => {
				if (event.type === "compaction_start") {
					stream.push({
						type: "compaction",
						reason: event.reason,
						phase: "started",
					});
					return;
				}
				if (event.type === "compaction_end") {
					const { reason, result } = event;
					if (!result) {
						stream.push({
							type: "compaction",
							reason,
							phase: event.aborted ? "cancelled" : "failed",
						});
						return;
					}
					stream.push({
						type: "compaction",
						reason,
						phase: "completed",
						willRetry: event.willRetry,
						tokensBefore: result.tokensBefore,
						...(result.estimatedTokensAfter === undefined
							? {}
							: { estimatedTokensAfter: result.estimatedTokensAfter }),
					});
					return;
				}
				if (event.type === "auto_retry_start") {
					stream.push({
						type: "retry",
						retry: event.attempt,
						maxRetries: event.maxAttempts,
						delayMs: event.delayMs,
					});
					return;
				}
				if (
					event.type === "message_end" &&
					event.message.role === "assistant"
				) {
					const message = event.message;
					stopped = message.stopReason;
					const model = message.responseModel ?? message.model;
					const thinking = contentText(message.content, "thinking", "thinking");
					const finalText = contentText(message.content, "text", "text");
					// Intermediate commentary stays in the trace, outside the expert's deliverable.
					text = finalText ?? "";
					stream.push({
						type: "turn",
						stopReason: message.stopReason,
						...(typeof model === "string" && model.length > 0 ? { model } : {}),
						...(typeof message.provider === "string" &&
						message.provider.length > 0
							? { provider: message.provider }
							: {}),
						...(thinking === undefined || thinking.length === 0
							? {}
							: { thinking }),
						...(finalText === undefined || finalText.length === 0
							? {}
							: { text: finalText }),
						...normalizeUsage(message.usage),
					});
					return;
				}

				if (event.type === "message_update") {
					if (event.assistantMessageEvent.type === "text_delta") {
						const delta = event.assistantMessageEvent.delta;
						text += delta;
						stream.push({ type: "delta", text: delta });
						return;
					}
					if (event.assistantMessageEvent.type === "thinking_delta") {
						stream.push({
							type: "thinking",
							text: event.assistantMessageEvent.delta,
						});
						return;
					}
				}

				if (event.type === "tool_execution_start") {
					const target = describeToolTarget(event.args);
					const startedAt = Date.now();
					pending.set(event.toolCallId, { args: event.args, startedAt });
					stream.push({
						type: "tool",
						name: event.toolName,
						callId: event.toolCallId,
						phase: "started",
						startedAt,
						...(target === undefined ? {} : { target }),
						...formatToolInput(event.args),
					});
					return;
				}

				if (event.type === "tool_execution_end") {
					const call = pending.get(event.toolCallId);
					pending.delete(event.toolCallId);
					const target =
						describeToolTarget(call?.args) ?? describeToolTarget(event.result);
					const startedAt = call?.startedAt;
					const durationMs =
						typeof event.durationMs === "number"
							? event.durationMs
							: startedAt === undefined
								? undefined
								: Date.now() - startedAt;
					stream.push({
						type: "tool",
						name: event.toolName,
						callId: event.toolCallId,
						phase: "completed",
						...(startedAt === undefined
							? {}
							: {
									startedAt,
									...(durationMs === undefined ? {} : { durationMs }),
								}),
						ok: !event.isError,
						...(target === undefined ? {} : { target }),
						...formatToolInput(call?.args),
						...formatToolResult(event.result),
					});
					// Compare the full call and result. Trace labels omit line ranges and clip long paths.
					if (!call || (!event.isError && !observations.has(event.toolName))) {
						lastObservation = undefined;
						return;
					}
					const observation = Bun.hash(
						stableJson([
							event.toolName,
							call.args,
							event.isError,
							event.result,
						]),
					);
					repeats = observation === lastObservation ? repeats + 1 : 1;
					lastObservation = observation;
					if (repeats === 3 && !aborting) {
						stalled = new RenderingError(
							`连续三次调用 ${event.toolName} 的参数和结果完全相同，已停止当前专家。请检查任务资料和工具权限。`,
							"TOOL_LOOP",
						);
						abort();
					}
					return;
				}
			});

			request.signal?.addEventListener("abort", abort, { once: true });
			const prompt = (async () => {
				try {
					request.signal?.throwIfAborted();
					const screenshots = request.imagePaths ?? [];
					const imageCapable = selectedModel?.input?.includes("image") === true;
					const images = imageCapable
						? await Promise.all(
								screenshots.map(async (path) => ({
									type: "image" as const,
									mimeType: "image/png",
									data: (await readFile(path)).toString("base64"),
								})),
							)
						: [];
					const evidence =
						screenshots.length === 0
							? ""
							: imageCapable
								? "\n本次附上当前页面截图，顺序为 " +
									screenshots.join("、") +
									"。根据实际图片评价构图与视觉层次。"
								: "\n截图视觉复核未完成：当前模型没有声明图片输入能力。明确报告此限制，仅检查文本与代码，不得声称已看截图。";
					if (screenshots.length)
						stream.push({ type: "images", attached: images.length > 0 });
					const input =
						request.prompt +
						evidence +
						(browser
							? `\n仅用 browser_navigate 打开 ${browser.url}，按需复核交互、控制台或截图。无需保存文件。`
							: "");
					if (images.length) await session.prompt(input, { images });
					else await session.prompt(input);
					request.signal?.throwIfAborted();
					if (stopped === "error")
						throw new ExternalServiceError(
							"模型网关",
							"本轮请求失败，未生成有效回复",
						);
					if (stopped === "aborted")
						throw new RenderingError(
							"模型在回复完成前中止了本轮请求",
							"MODEL_ABORTED",
						);
					if (stopped === "length")
						throw new OutputBudgetError(
							"这一轮把输出预算用完了，没来得及写完内容或调用工具；提高模型的 maxTokens 后重试",
						);
					stream.push({ type: "end", text });
					stream.close();
				} catch (error) {
					stream.fail(stalled ?? error);
				} finally {
					finished = true;
				}
			})();

			try {
				yield* stream;
			} finally {
				request.signal?.removeEventListener("abort", abort);
				try {
					if (!finished) {
						aborting ??= session.abort();
						await aborting;
					}
					await prompt;
				} finally {
					unsubscribe();
					await close();
				}
			}
		},
	};
}
