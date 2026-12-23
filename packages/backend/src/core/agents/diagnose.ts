import { readFile } from "node:fs/promises";
import { extname, resolve } from "node:path";
import { type ParserOptions, parse as parseJavaScript } from "@babel/parser";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { HtmlValidate } from "html-validate/browser";
import { type DefaultTreeAdapterMap, parse } from "parse5";
import {
	DiagnosticSeverity,
	getCSSLanguageService,
	TextDocument,
} from "vscode-css-languageservice";
import { z } from "zod";
import { workspaceGuardViolation } from "./workspace-guard.ts";

const css = getCSSLanguageService();
// parse5 recovers from mismatched tags without reporting a parse error.
const html = new HtmlValidate({ rules: { "close-order": "error" } });
const args = z.strictObject({
	paths: z.array(z.string().min(1)).min(1).max(20),
});
const maxIssues = 30;

function diagnose(path: string, source: string) {
	const document = TextDocument.create(path, "html", 1, source);
	const issues: string[] = [];
	function report(language: string, offset: number, message: string) {
		if (issues.length >= maxIssues) return;
		const { line, character } = document.positionAt(offset);
		const start = document.offsetAt({ line, character: 0 });
		const at = start + character;
		const end = document.offsetAt({ line: line + 1, character: 0 });
		const before =
			(character > 80 ? "…" : "") +
			source.slice(Math.max(start, at - 80), at).replaceAll("\t", "  ");
		const after =
			source
				.slice(at, Math.min(end, at + 80))
				.replace(/[\r\n]+$/u, "")
				.replaceAll("\t", "  ") + (end > at + 80 ? "…" : "");
		const point = source.codePointAt(at);
		const found =
			point === undefined
				? "文件末尾"
				: JSON.stringify(String.fromCodePoint(point));
		const marker = `${" ".repeat(Bun.stringWidth(before))}^ 此处为 ${found}`;
		issues.push(
			`${path}:${line + 1}:${character + 1} [${language}] ${message.slice(0, 240)}\n${before}${after}\n${marker}`,
		);
	}
	function styles(text: string, start: number) {
		const sheet = TextDocument.create("file:///style.css", "css", 1, text);
		for (const issue of css.doValidation(sheet, css.parseStylesheet(sheet))) {
			if (issue.severity === DiagnosticSeverity.Error)
				report("CSS", start + sheet.offsetAt(issue.range.start), issue.message);
		}
	}
	function script(text: string, start: number, options: ParserOptions) {
		try {
			parseJavaScript(text, options);
		} catch (error) {
			if (
				!(error instanceof SyntaxError) ||
				!("pos" in error) ||
				typeof error.pos !== "number"
			)
				throw error;
			report(
				"JS",
				start + error.pos,
				error.message.replace(/ \(\d+:\d+\)$/u, ""),
			);
		}
	}
	function element(node: DefaultTreeAdapterMap["element"]) {
		const loc = node.sourceCodeLocation;
		if (!loc?.startTag) return;
		for (const attr of node.attrs) {
			const location = loc.attrs?.[attr.name];
			if (!location || (attr.name !== "style" && !attr.name.startsWith("on")))
				continue;
			const assignment = /^[^=]+?=\s*["']?/u.exec(
				source.slice(location.startOffset, location.endOffset),
			);
			if (!assignment) continue;
			const start = location.startOffset + assignment[0].length;
			if (attr.name === "style") styles(`a{${attr.value}}`, start - 2);
			else
				script(attr.value, start, {
					sourceType: "script",
					allowReturnOutsideFunction: true,
				});
		}
		if (node.tagName !== "style" && node.tagName !== "script") return;
		const start = loc.startTag.endOffset;
		const text = source.slice(start, loc.endTag?.startOffset ?? loc.endOffset);
		const type =
			node.attrs
				.find((attr) => attr.name === "type")
				?.value.trim()
				.toLowerCase() ?? "";
		if (node.tagName === "style") {
			if (!type || type === "text/css") styles(text, start);
			return;
		}
		if (node.attrs.some((attr) => attr.name === "src")) return;
		if (
			!type ||
			type === "module" ||
			/^(?:application|text)\/(?:java|ecma)script$/u.test(type)
		)
			script(text, start, {
				sourceType: type === "module" ? "module" : "script",
			});
	}
	function visit(node: DefaultTreeAdapterMap["node"]) {
		if ("tagName" in node) element(node);
		if ("content" in node) visit(node.content);
		if ("childNodes" in node) for (const child of node.childNodes) visit(child);
	}
	const ext = extname(path).toLowerCase();
	switch (ext) {
		case ".html":
		case ".htm":
			for (const result of html.validateStringSync(source).results)
				for (const issue of result.messages)
					if (issue.ruleId === "close-order")
						report("HTML", issue.offset, issue.message);
			visit(
				parse(source, {
					sourceCodeLocationInfo: true,
					onParseError: (error) =>
						report("HTML", error.startOffset, error.code),
				}),
			);
			break;
		case ".css":
			styles(source, 0);
			break;
		case ".js":
		case ".mjs":
		case ".jsx":
			script(source, 0, {
				sourceType: ext === ".mjs" ? "module" : "unambiguous",
				plugins: ext === ".jsx" ? ["jsx"] : [],
			});
			break;
		default:
			throw new Error(`不支持此文件的语法诊断：${path}`);
	}
	return issues;
}

export function diagnoseTool(cwd: string): ToolDefinition {
	return {
		name: "diagnose",
		label: "语法诊断",
		description:
			"一次检查本轮改动的 HTML（含内联样式与 JS）、CSS、JS、MJS、JSX 文件。paths 列出所有待查文件，不跟随外链，不执行脚本。返回文件、行、列和语法错误，不验证渲染或交互。",
		parameters: {
			type: "object",
			properties: {
				paths: {
					type: "array",
					items: { type: "string", minLength: 1 },
					minItems: 1,
					maxItems: 20,
				},
			},
			required: ["paths"],
			additionalProperties: false,
		},
		async execute(_id, raw, signal) {
			const paths = new Set(args.parse(raw).paths);
			const issues: string[] = [];
			for (const path of paths) {
				signal?.throwIfAborted();
				const reason = workspaceGuardViolation("read", { path }, cwd);
				if (reason) throw new Error(reason);
				const source = await readFile(resolve(cwd, path), {
					encoding: "utf8",
					signal,
				});
				issues.push(...diagnose(path, source));
			}
			const text = issues.length
				? issues.slice(0, maxIssues).join("\n") +
					(issues.length >= maxIssues ? "\n仅展示前 30 项。" : "")
				: `${paths.size} 个文件未发现语法错误。渲染与交互由平台检查。`;
			return {
				content: [{ type: "text", text }],
				details: { paths: [...paths] },
			};
		},
	};
}
