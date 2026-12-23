import { extname } from "node:path";
import { strFromU8, unzipSync } from "fflate";
import { z } from "zod";
import { extractPdfText, htmlToText } from "../documents/extract.ts";
import type { KnowledgeKind } from "./types.ts";

interface ParsedKnowledgeEntry {
	readonly code: string;
	readonly title: string;
	readonly kind: KnowledgeKind;
	readonly content: string;
	readonly sourcePage?: number;
	readonly metadata: Readonly<Record<string, unknown>>;
}

export interface ParsedKnowledgeDocument {
	readonly sourceType: string;
	readonly title?: string;
	readonly entries: readonly ParsedKnowledgeEntry[];
}

export class KnowledgeParseError extends Error {}

const MAX_ENTRY_CHARS = 2400;
const MAX_ENTRIES = 2000;

const structuredEntrySchema = z.object({
	code: z.string().trim().min(1).max(64).optional(),
	id: z.string().trim().min(1).max(64).optional(),
	title: z.string().trim().min(1).max(200),
	kind: z.enum(["clause", "component", "example", "general"]).optional(),
	content: z.string().min(1),
	sourcePage: z.number().int().positive().optional(),
	metadata: z.record(z.string(), z.unknown()).optional(),
});
const structuredDocumentSchema = z.object({
	title: z.string().trim().min(1).max(200).optional(),
	entries: z.array(structuredEntrySchema).min(1),
});

/** Parse one uploaded design document into addressable, citable knowledge entries. */
export async function parseKnowledgeDocument(
	name: string,
	bytes: Uint8Array,
): Promise<ParsedKnowledgeDocument> {
	const extension = extname(name).toLowerCase();
	if (bytes.byteLength === 0) throw new KnowledgeParseError("知识文档为空");
	if (bytes.byteLength > 16 * 1024 * 1024)
		throw new KnowledgeParseError("知识文档不能超过 16 MiB");

	if (extension === ".json") return parseJsonDocument(bytes);
	if (extension === ".pdf") {
		if (!Buffer.from(bytes.subarray(0, 5)).equals(Buffer.from("%PDF-")))
			throw new KnowledgeParseError("文件不是有效 PDF");
		let text: string;
		try {
			text = await extractPdfText(bytes);
		} catch (error) {
			throw new KnowledgeParseError(
				`PDF 解析失败：文件可能受密码保护或已损坏（${error instanceof Error ? error.message : String(error)}）`,
			);
		}
		if (!text.trim())
			throw new KnowledgeParseError(
				"此 PDF 未提取到文字，扫描件暂不支持 OCR；请提供文字版 PDF",
			);
		return parseMarkdownDocument(text, "pdf");
	}
	if (extension === ".docx") {
		if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b)
			throw new KnowledgeParseError("文件不是有效的 Word .docx 文档");
		let markdown: string;
		try {
			markdown = docxMarkdown(bytes);
		} catch (error) {
			throw new KnowledgeParseError(
				`Word 文档解析失败：${error instanceof Error ? error.message : String(error)}`,
			);
		}
		if (!markdown.trim())
			throw new KnowledgeParseError("Word 文档没有可提取的文字");
		return parseMarkdownDocument(markdown, "docx");
	}
	if (
		extension === ".md" ||
		extension === ".markdown" ||
		extension === ".txt" ||
		extension === ".html" ||
		extension === ".htm"
	) {
		let text = stripBom(new TextDecoder().decode(bytes));
		if (extension === ".html" || extension === ".htm") {
			text = htmlToText(text);
			return plainDocument(text, "html");
		}
		if (extension === ".md" || extension === ".markdown")
			return parseMarkdownDocument(text, "markdown");
		return plainDocument(text, "text");
	}
	throw new KnowledgeParseError(
		"不支持的知识文档格式：请上传 Markdown、TXT、HTML、JSON、PDF 或 DOCX",
	);
}

function parseJsonDocument(bytes: Uint8Array): ParsedKnowledgeDocument {
	let parsed: unknown;
	try {
		parsed = JSON.parse(stripBom(new TextDecoder().decode(bytes)));
	} catch (error) {
		throw new KnowledgeParseError(
			`JSON 知识文档格式不正确：${error instanceof Error ? error.message : String(error)}`,
		);
	}
	const structured = structuredDocumentSchema.safeParse(parsed);
	if (!structured.success) {
		throw new KnowledgeParseError(
			"JSON 知识文档需要 { title?, entries: [{ code?, title, kind?, content, sourcePage?, metadata? }] }",
		);
	}
	const entries = normalizeEntries(
		structured.data.entries.map((entry, index) => ({
			code: entry.code ?? entry.id ?? `E${String(index + 1).padStart(3, "0")}`,
			title: entry.title,
			kind: entry.kind ?? "clause",
			content: entry.content,
			...(entry.sourcePage === undefined
				? {}
				: { sourcePage: entry.sourcePage }),
			metadata: entry.metadata ?? {},
		})),
		"clause",
	);
	return {
		sourceType: "json",
		...(structured.data.title ? { title: structured.data.title } : {}),
		entries,
	};
}

interface RawSection {
	readonly heading?: string;
	readonly content: string;
}

function parseMarkdownDocument(
	markdown: string,
	sourceType: string,
): ParsedKnowledgeDocument {
	const text = stripBom(markdown).replace(/\r\n?/g, "\n").trim();
	if (!text) throw new KnowledgeParseError("文档没有可提取的文字");
	let documentTitle: string | undefined;
	const sections: RawSection[] = [];
	let current: { heading: string; lines: string[] } | undefined;
	const preamble: string[] = [];
	let inFence = false;
	let fenceMarker = "";
	for (const line of text.split("\n")) {
		const fence = /^\s*(```+|~~~+)/u.exec(line);
		if (fence !== null) {
			const marker = fence[1]?.[0] ?? "`";
			if (!inFence) {
				inFence = true;
				fenceMarker = marker;
			} else if (marker === fenceMarker) {
				inFence = false;
			}
			if (current) current.lines.push(line);
			else if (sections.length === 0) preamble.push(line);
			continue;
		}
		const heading = !inFence ? /^(#{1,6})\s+(.+?)\s*#*\s*$/u.exec(line) : null;
		if (heading !== null) {
			const level = heading[1]?.length ?? 0;
			const title = heading[2]?.trim() ?? "";
			if (
				level === 1 &&
				documentTitle === undefined &&
				current === undefined &&
				sections.length === 0
			) {
				documentTitle = title;
				continue;
			}
			if (current) {
				sections.push({
					heading: current.heading,
					content: current.lines.join("\n"),
				});
			}
			current = { heading: title, lines: [] };
			continue;
		}
		if (current) current.lines.push(line);
		else if (sections.length === 0) preamble.push(line);
	}
	if (current) {
		sections.push({
			heading: current.heading,
			content: current.lines.join("\n"),
		});
	}
	const preambleText = preamble.join("\n").trim();
	if (preambleText.length > 0) {
		sections.unshift({
			heading: documentTitle ?? "概述",
			content: preambleText,
		});
	}
	const usable = sections.filter(
		(section) => section.content.trim().length > 0,
	);
	if (usable.length === 0)
		throw new KnowledgeParseError("文档没有可提取的正文内容");
	const used = new Set<string>();
	const entries: ParsedKnowledgeEntry[] = [];
	for (const [index, section] of usable.entries()) {
		const heading = section.heading ?? `段落 ${index + 1}`;
		const parsedHeading = splitHeadingCode(heading, index);
		const code = uniqueCode(parsedHeading.code, used);
		const chunks = splitContent(section.content.trim());
		for (const [chunkIndex, content] of chunks.entries()) {
			entries.push({
				code:
					chunkIndex === 0
						? code
						: uniqueCode(`${code}-${chunkIndex + 1}`, used),
				title: parsedHeading.title,
				kind: "clause",
				content,
				metadata: {},
			});
		}
	}
	assertEntryLimit(entries);
	return {
		sourceType,
		...(documentTitle ? { title: documentTitle } : {}),
		entries,
	};
}

function plainDocument(
	text: string,
	sourceType: string,
): ParsedKnowledgeDocument {
	const trimmed = text.trim();
	if (!trimmed) throw new KnowledgeParseError("文档没有可提取的文字");
	const entries: ParsedKnowledgeEntry[] = [];
	const chunks = splitContent(trimmed);
	for (const [index, content] of chunks.entries()) {
		entries.push({
			code: `E${String(index + 1).padStart(3, "0")}`,
			title: index === 0 ? "文档内容" : `文档内容 ${index + 1}`,
			kind: "general",
			content,
			metadata: {},
		});
	}
	assertEntryLimit(entries);
	return { sourceType, entries };
}

function splitHeadingCode(
	heading: string,
	index: number,
): { code: string; title: string } {
	const bracket =
		/^[[【]\s*([A-Za-z][A-Za-z0-9._-]{1,63})\s*[\]】]\s*(.*)$/u.exec(heading);
	if (bracket !== null && bracket[1] !== undefined) {
		return { code: bracket[1], title: bracket[2]?.trim() || bracket[1] };
	}
	const prefixed = /^([A-Z]{1,4}\d+(?:[._-]\d+)*)\s*[:：\-—]?\s+(.+)$/u.exec(
		heading,
	);
	if (
		prefixed !== null &&
		prefixed[1] !== undefined &&
		prefixed[2] !== undefined
	) {
		return { code: prefixed[1], title: prefixed[2].trim() };
	}
	return {
		code: `E${String(index + 1).padStart(3, "0")}`,
		title: heading.trim(),
	};
}

function normalizeEntries(
	entries: readonly ParsedKnowledgeEntry[],
	defaultKind: KnowledgeKind,
): ParsedKnowledgeEntry[] {
	const used = new Set<string>();
	const result: ParsedKnowledgeEntry[] = [];
	for (const entry of entries) {
		const code = uniqueCode(entry.code.trim(), used);
		const content = entry.content.trim();
		if (content.length === 0)
			throw new KnowledgeParseError(`条目 ${code} 的内容为空`);
		const chunks = splitContent(content);
		for (const [index, chunk] of chunks.entries()) {
			result.push({
				code: index === 0 ? code : uniqueCode(`${code}-${index + 1}`, used),
				title: entry.title,
				kind: entry.kind ?? defaultKind,
				content: chunk,
				...(entry.sourcePage === undefined
					? {}
					: { sourcePage: entry.sourcePage }),
				metadata: entry.metadata ?? {},
			});
		}
	}
	assertEntryLimit(result);
	return result;
}

function uniqueCode(code: string, used: Set<string>): string {
	let candidate = code;
	let suffix = 2;
	while (used.has(candidate)) {
		candidate = `${code}-${suffix}`;
		suffix += 1;
	}
	used.add(candidate);
	return candidate;
}

function splitContent(content: string): readonly string[] {
	if (content.length <= MAX_ENTRY_CHARS) return [content];
	const chunks: string[] = [];
	let current = "";
	const flush = () => {
		if (current.trim().length > 0) chunks.push(current.trim());
		current = "";
	};
	for (const paragraph of content.split(/\n{2,}/u)) {
		const piece = paragraph.trim();
		if (!piece) continue;
		if (piece.length > MAX_ENTRY_CHARS) {
			flush();
			for (let offset = 0; offset < piece.length; offset += MAX_ENTRY_CHARS) {
				const part = piece.slice(offset, offset + MAX_ENTRY_CHARS).trim();
				if (part) chunks.push(part);
			}
			continue;
		}
		if (
			current.length > 0 &&
			current.length + 2 + piece.length > MAX_ENTRY_CHARS
		) {
			flush();
		}
		current = current.length === 0 ? piece : `${current}\n\n${piece}`;
	}
	flush();
	return chunks.length > 0 ? chunks : [content];
}

function assertEntryLimit(entries: readonly unknown[]): void {
	if (entries.length > MAX_ENTRIES)
		throw new KnowledgeParseError(`单份知识文档最多 ${MAX_ENTRIES} 个条目`);
	if (entries.length === 0)
		throw new KnowledgeParseError("文档没有可提取的条目");
}

function docxMarkdown(bytes: Uint8Array): string {
	const files = unzipSync(bytes);
	const raw = files["word/document.xml"];
	if (!raw) throw new Error("缺少 word/document.xml");
	const xml = strFromU8(raw);
	const paragraphs: string[] = [];
	for (const match of xml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/gu)) {
		const body = match[1] ?? "";
		const style = /<w:pStyle\b[^>]*w:val="([^"]*)"/u.exec(body)?.[1] ?? "";
		const text = [...body.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/gu)]
			.map((piece) => decodeXml(piece[1] ?? ""))
			.join("")
			.trim();
		if (!text) continue;
		if (/^Title$/iu.test(style)) paragraphs.push(`# ${text}`);
		else if (/^(?:Heading\s*1|标题\s*1|1)$/iu.test(style))
			paragraphs.push(`## ${text}`);
		else {
			const nested = /^Heading\s*(\d+)$/iu.exec(style)?.[1];
			if (nested !== undefined && Number(nested) > 1)
				paragraphs.push(
					`${"#".repeat(Math.min(6, Number(nested) + 1))} ${text}`,
				);
			else if (/ListParagraph/iu.test(style)) paragraphs.push(`- ${text}`);
			else paragraphs.push(text);
		}
	}
	return paragraphs.join("\n\n");
}

function decodeXml(text: string): string {
	return text
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
