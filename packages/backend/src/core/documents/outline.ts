import { strFromU8, unzipSync } from "fflate";
import { z } from "zod";

/** One editable slide. Text is kept as plain strings; escaping happens in the OOXML writer. */
const slideSchema = z.object({
	title: z.string().trim().min(1).max(200),
	bullets: z.array(z.string().trim().min(1).max(2000)).max(60).default([]),
	notes: z.string().trim().max(5000).optional(),
});

export const deckSchema = z.object({
	title: z.string().trim().min(1).max(200),
	subtitle: z.string().trim().max(300).optional(),
	slides: z.array(slideSchema).min(1).max(200),
	source: z.string().trim().max(500).optional(),
});
export type Slide = z.infer<typeof slideSchema>;
export type Deck = z.infer<typeof deckSchema>;

const MAX_BULLETS_PER_SLIDE = 10;

function splitLongSlides(slides: readonly Slide[]): Slide[] {
	const result: Slide[] = [];
	for (const slide of slides) {
		if (slide.bullets.length <= MAX_BULLETS_PER_SLIDE) {
			result.push(slide);
			continue;
		}
		const chunks = Math.ceil(slide.bullets.length / MAX_BULLETS_PER_SLIDE);
		for (let index = 0; index < chunks; index += 1) {
			const part = slide.bullets.slice(
				index * MAX_BULLETS_PER_SLIDE,
				(index + 1) * MAX_BULLETS_PER_SLIDE,
			);
			result.push({
				title:
					index === 0
						? slide.title
						: `${slide.title}（续 ${index + 1}）`.slice(0, 200),
				bullets: part,
				...(index === 0 && slide.notes !== undefined
					? { notes: slide.notes }
					: {}),
			});
		}
	}
	return result;
}

function decodeXmlEntities(text: string): string {
	return text
		.replace(/&#x([0-9a-f]+);/giu, (_, code: string) =>
			String.fromCodePoint(Number.parseInt(code, 16)),
		)
		.replace(/&#(\d+);/gu, (_, code: string) =>
			String.fromCodePoint(Number.parseInt(code, 10)),
		)
		.replace(/&lt;/gu, "<")
		.replace(/&gt;/gu, ">")
		.replace(/&quot;/gu, '"')
		.replace(/&apos;/gu, "'")
		.replace(/&amp;/gu, "&");
}

function docxParagraphText(xml: string): string {
	let output = "";
	const token =
		/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:br\s*\/>|<w:cr\s*\/>/gu;
	for (const match of xml.matchAll(token)) {
		if (match[1] !== undefined) output += decodeXmlEntities(match[1]);
		else if (match[0].startsWith("<w:tab")) output += "\t";
		else output += "\n";
	}
	return output
		.replace(/\u00a0/gu, " ")
		.replace(/[ \t]+/gu, " ")
		.trim();
}

interface DocxParagraph {
	readonly text: string;
	readonly level: number | undefined;
	readonly list: boolean;
	readonly subtitle: boolean;
}

function docxParagraphs(bytes: Uint8Array): DocxParagraph[] {
	let archive: Record<string, Uint8Array>;
	try {
		archive = unzipSync(bytes);
	} catch (error) {
		throw new Error("Word 文档不是有效的 .docx 文件或已损坏", { cause: error });
	}
	const document = archive["word/document.xml"];
	if (!document) throw new Error("Word 文档缺少 word/document.xml");
	const xml = strFromU8(document);
	const paragraphs: DocxParagraph[] = [];
	for (const match of xml.matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/gu)) {
		const body = match[0];
		const text = docxParagraphText(body);
		if (!text) continue;
		const style = /<w:pStyle\b[^>]*w:val="([^"]+)"/u.exec(body)?.[1] ?? "";
		const levelMatch = /(?:heading|标题)\s*([1-9])/iu.exec(style);
		const level = /(?:^title$|^标题$)/iu.test(style)
			? 0
			: levelMatch?.[1] !== undefined
				? Number(levelMatch[1])
				: /^[1-9]$/u.test(style)
					? Number(style)
					: undefined;
		const list = /<w:numPr\b/u.test(body) || /^listparagraph$/iu.test(style);
		const subtitle = /^(?:subtitle|副标题)$/iu.test(style);
		paragraphs.push({ text, level, list, subtitle });
	}
	return paragraphs;
}

/** Convert Word paragraphs to readable Markdown-ish text for attachments and prompts. */
export function docxMarkdown(bytes: Uint8Array): string {
	const paragraphs = docxParagraphs(bytes);
	if (paragraphs.length === 0) throw new Error("Word 文档没有可提取的文字");
	return paragraphs
		.map((paragraph) => {
			if (paragraph.level === 0) return `# ${paragraph.text}`;
			if (paragraph.level !== undefined)
				return `${"#".repeat(Math.min(6, Math.max(2, paragraph.level + 1)))} ${paragraph.text}`;
			return paragraph.list ? `- ${paragraph.text}` : paragraph.text;
		})
		.join("\n");
}

/** Build a slide deck from a Word document: Title/H1 becomes the deck title and H1/H2/H3 start slides. */
export function outlineFromDocx(
	bytes: Uint8Array,
	fallbackTitle: string,
): Deck {
	const paragraphs = docxParagraphs(bytes);
	if (paragraphs.length === 0) throw new Error("Word 文档没有可提取的文字");
	let title = fallbackTitle.trim() || "未命名文档";
	let subtitle: string | undefined;
	const slides: { title: string; bullets: string[] }[] = [];
	let current: { title: string; bullets: string[] } | undefined;
	let bodyOnly: string[] = [];
	let sawTitle = false;

	for (const paragraph of paragraphs) {
		const text = paragraph.text;
		if (
			paragraph.subtitle &&
			slides.length === 0 &&
			!current &&
			subtitle === undefined
		) {
			subtitle = text.slice(0, 300);
			continue;
		}
		if (!sawTitle) {
			if (
				paragraph.level === 0 ||
				(paragraph.level === 1 && slides.length === 0 && !current)
			) {
				title = text;
				sawTitle = true;
				continue;
			}
		}
		if (paragraph.level !== undefined && paragraph.level >= 1) {
			if (current && (current.bullets.length > 0 || current.title.length > 0)) {
				slides.push(current);
			}
			current = { title: text, bullets: [] };
			continue;
		}
		if (paragraph.level === 0) {
			if (current) slides.push(current);
			current = { title: text, bullets: [] };
			continue;
		}
		if (current) current.bullets.push(text);
		else bodyOnly.push(text);
	}
	if (current) slides.push(current);
	if (slides.length === 0 && bodyOnly.length > 0) {
		// A Word document without heading styles still converts into one readable slide.
		slides.push({ title, bullets: bodyOnly });
		bodyOnly = [];
	}
	if (slides.length === 0) {
		throw new Error("Word 文档里没有可转换成幻灯片的标题或正文");
	}
	const normalized = splitLongSlides(
		slides.map((slide) => ({
			title: slide.title,
			bullets:
				slide.bullets.length > 0
					? slide.bullets
					: bodyOnly.length
						? [bodyOnly.join(" ")]
						: ["（正文见原 Word 文档）"],
		})),
	);
	return deckSchema.parse({
		title,
		...(subtitle ? { subtitle } : {}),
		slides: normalized,
		source: "Word 文档转换",
	});
}

/** Parse a Markdown outline (`# title`, `## slide title`, bullets) into a slide deck. */
export function outlineFromMarkdown(
	markdown: string,
	fallbackTitle: string,
): Deck {
	const lines = markdown.replace(/\r\n?/gu, "\n").split("\n");
	let title = fallbackTitle.trim() || "未命名文档";
	let subtitle: string | undefined;
	let sawTitle = false;
	const slides: { title: string; bullets: string[] }[] = [];
	let current: { title: string; bullets: string[] } | undefined;
	const bodyBeforeSlides: string[] = [];
	let inFence = false;

	for (const raw of lines) {
		const line = raw.trim();
		if (line.startsWith("```")) {
			inFence = !inFence;
			continue;
		}
		if (inFence || line.length === 0) continue;
		const heading = /^(#{1,4})\s+(.+)$/u.exec(line);
		if (heading) {
			const level = heading[1]?.length ?? 1;
			const text = heading[2]?.replace(/[*_`]/gu, "").trim() ?? "";
			if (level === 1 && !sawTitle && slides.length === 0 && !current) {
				title = text.slice(0, 200) || title;
				sawTitle = true;
				continue;
			}
			if (level === 1 && sawTitle && !current && slides.length === 0) {
				title = text.slice(0, 200) || title;
				continue;
			}
			if (current) slides.push(current);
			current = { title: text.slice(0, 200) || "幻灯片", bullets: [] };
			continue;
		}
		const bullet =
			/^(?:[-*+]|\d+[.)、])\s+(.+)$/u.exec(line)?.[1]?.trim() ?? line;
		if (current) {
			if (
				current.bullets.length > 0 &&
				/^\s{2,}/u.test(raw) &&
				!/^(?:[-*+]|\d+[.)、])\s+/u.test(line)
			) {
				const last = current.bullets.length - 1;
				current.bullets[last] = `${current.bullets[last]} ${bullet}`;
			} else {
				current.bullets.push(bullet);
			}
		} else {
			bodyBeforeSlides.push(bullet);
		}
	}
	if (current) slides.push(current);
	if (slides.length > 0 && bodyBeforeSlides.length > 0) {
		const [first, ...rest] = bodyBeforeSlides;
		if (!subtitle && first !== undefined) subtitle = first.slice(0, 300);
		if (rest.length > 0) slides[0]?.bullets.unshift(...rest);
	}
	if (slides.length === 0 && bodyBeforeSlides.length > 0) {
		slides.push({ title, bullets: bodyBeforeSlides });
	}
	if (slides.length === 0)
		throw new Error("文档提纲没有可用的幻灯片标题或正文");
	return deckSchema.parse({
		title,
		...(subtitle ? { subtitle } : {}),
		slides: splitLongSlides(
			slides.map((slide) => ({
				title: slide.title.slice(0, 200),
				bullets: slide.bullets.map((item) => item.slice(0, 2000)).slice(0, 60),
			})),
		),
	});
}

export function renderOutlineMarkdown(deck: Deck): string {
	const lines = [`# ${deck.title}`, ""];
	if (deck.subtitle) lines.push(deck.subtitle, "");
	for (const slide of deck.slides) {
		lines.push(`## ${slide.title}`, "");
		for (const bullet of slide.bullets) lines.push(`- ${bullet}`);
		if (slide.bullets.length > 0) lines.push("");
	}
	return `${lines.join("\n").trimEnd()}\n`;
}
