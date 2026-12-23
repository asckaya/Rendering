import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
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
import { envelope, isCompleteDocument } from "./html.ts";
import type { PageState } from "./state.ts";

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
		state.html = await readFile(path, "utf8");
		if (!isCompleteDocument(state.html))
			throw new Error("Vite 构建入口不是完整 HTML 文档");
		state.artifactDir = "dist";
	} else {
		const file = await readIfExists(workspace, PAGE_ENTRY);
		const source = file ?? state.experts[designerRole] ?? "";
		const markup =
			/<(section|div|main|header|footer|nav|article|aside|h1|h2|ul|p)\b/iu.test(
				source,
			);
		state.html = annotateHtmlAnchors(
			isCompleteDocument(source)
				? source
				: envelope(markup ? source : "", toCssVariables(tokens)),
		);
		await mkdir(join(workspace, "dist"), { recursive: true });
		await writeFile(path, state.html);
		const files = await readdir(join(workspace, "dist"));
		state.artifactDir = files.some((name) => name !== "index.html")
			? "dist"
			: undefined;
	}
	state.experts.built = PAGE_ENTRY;
}
