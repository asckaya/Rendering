import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { extractText, getDocumentProxy } from "unpdf";

/** Where PDF.js CMaps and standard fonts live: beside a compiled executable, else in node_modules. */
export function pdfjsDataDirectory(): string {
	const packaged = join(dirname(process.execPath), "pdfjs");
	if (
		existsSync(join(packaged, "cmaps")) &&
		existsSync(join(packaged, "standard_fonts"))
	)
		return packaged;
	try {
		return dirname(
			createRequire(import.meta.url).resolve("pdfjs-dist/package.json"),
		);
	} catch (error) {
		throw new Error(
			"PDF 解析组件缺失：请安装依赖，或将 dist/pdfjs 与可执行文件放在同一目录",
			{ cause: error },
		);
	}
}

/** Extract a text PDF's contents in-process with PDF.js; CJK radicals are folded to canonical characters. */
export async function extractPdfText(
	bytes: Uint8Array,
	resources = pdfjsDataDirectory(),
): Promise<string> {
	const pdf = await getDocumentProxy(new Uint8Array(bytes), {
		cMapUrl: `${join(resources, "cmaps")}/`,
		cMapPacked: true,
		standardFontDataUrl: `${join(resources, "standard_fonts")}/`,
		verbosity: 0,
	});
	try {
		const text = (await extractText(pdf, { mergePages: true })).text;
		// PDF.js can map unified ideographs to equivalent CJK radicals (e.g. ⽅ for 方).
		return text.replace(/[\u2E80-\u2EFF\u2F00-\u2FDF]/g, (char) =>
			char.normalize("NFKC"),
		);
	} finally {
		await pdf.loadingTask.destroy();
	}
}

/** Read HTML as reference text without executing scripts or styles. */
export function htmlToText(text: string): string {
	return text
		.replace(/<(script|style|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
		.replace(/<[^>]*>/g, " ")
		.replace(/&nbsp;/g, " ")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&")
		.replace(/[\t ]+/g, " ")
		.replace(/\n\s*\n/g, "\n")
		.trim();
}
