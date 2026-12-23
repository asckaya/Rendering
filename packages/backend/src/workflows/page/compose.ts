import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
	type Tokens,
	toCssVariables,
} from "../../core/design/design-tokens.ts";
import { PAGE_ENTRY, type Target } from "../../core/design/target.ts";
import { annotateHtmlAnchors } from "../../core/design/ui-anchor.ts";
import { injectAnchorRuntime } from "../../core/design/ui-anchor-runtime.ts";
import { annotateSourceDirectory } from "../../core/design/ui-anchor-source.ts";
import { readIfExists } from "../../core/run/workspace-files.ts";
import type { ThemeMode } from "./design-source.ts";
import { envelope, isCompleteDocument } from "./html.ts";
import type { PageState } from "./state.ts";

/**
 * Pin the document's chosen appearance. The browser's OS preference must not override a task
 * configured as light or dark; auto keeps the stylesheet's prefers-color-scheme behavior.
 */
export function applyThemeMode(
	html: string,
	themeMode: ThemeMode = "auto",
): string {
	if (themeMode === "auto") return html;
	const match = /<html\b[^>]*>/iu.exec(html);
	if (!match) return html;
	const tag = match[0]
		.replace(/\s+data-theme\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu, "")
		.replace(/^<html\b/iu, `<html data-theme="${themeMode}"`);
	return (
		html.slice(0, match.index) + tag + html.slice(match.index + match[0].length)
	);
}

export async function buildPage(workspace: string, signal: AbortSignal) {
	const { buildVite } = await import("../../core/infra/build-sandbox.ts");
	await annotateSourceDirectory(workspace, "src");
	await buildVite(workspace, signal);
	const entry = join(workspace, PAGE_ENTRY);
	const html = await readFile(entry, "utf8");
	await writeFile(entry, injectAnchorRuntime(html));
}

export async function composePage(
	state: PageState,
	workspace: string,
	tokens: Tokens,
	target: Target,
	designerRole: string,
	themeMode: ThemeMode = "auto",
): Promise<void> {
	if (target.id === "arkts") {
		if (!existsSync(join(workspace, target.source)))
			throw new Error("缺少 ArkTS 交付源码");
		state.artifactDir = target.source;
		state.experts.built = target.source;
		delete state.previewEntry;
		return;
	}
	const path = join(workspace, PAGE_ENTRY);
	if (target.vite) {
		const html = await readFile(path, "utf8");
		if (!isCompleteDocument(html))
			throw new Error("Vite 构建入口不是完整 HTML 文档");
		state.html = applyThemeMode(html, themeMode);
		if (state.html !== html) await writeFile(path, state.html);
		state.artifactDir = "dist";
	} else {
		const file = await readIfExists(workspace, PAGE_ENTRY);
		const source = file ?? state.experts[designerRole] ?? "";
		const markup =
			/<(section|div|main|header|footer|nav|article|aside|h1|h2|ul|p)\b/iu.test(
				source,
			);
		state.html = applyThemeMode(
			annotateHtmlAnchors(
				isCompleteDocument(source)
					? source
					: envelope(markup ? source : "", toCssVariables(tokens)),
			),
			themeMode,
		);
		if (existsSync(join(workspace, "dist/assets"))) state.artifactDir = "dist";
		await mkdir(join(workspace, "dist"), { recursive: true });
		await writeFile(path, state.html);
	}
	state.experts.built = PAGE_ENTRY;
}
