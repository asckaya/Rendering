import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Tokens, toCssVariables } from "../../core/design/design-tokens";
import { entryOf, previewEntryOf, type Target } from "../../core/design/target";
import { envelope, isCompleteDocument } from "./html";
import type { PageState } from "./state";

export async function composePage(
	state: PageState,
	workspace: string,
	tokens: Tokens,
	target: Target,
	designerRole = "page-designer",
): Promise<void> {
	for (const candidate of target.artifacts) {
		const built = join(workspace, candidate);
		if (!existsSync(built)) continue;

		// A single-file target is the file itself; directory targets (a React/Vue dist) go through the preview entry.
		const isDir = (await stat(built)).isDirectory();
		const entry = isDir ? previewEntryOf(target) : candidate;
		if (entry === undefined || !existsSync(join(workspace, entry))) continue;

		const contents = await readFile(join(workspace, entry), "utf8");
		if (!entry.endsWith(".html") || isCompleteDocument(contents)) {
			state.html = contents;
			state.experts.built = entry;
			state.artifactDir = isDir ? candidate : undefined;
			return;
		}
	}

	const reply = state.experts[designerRole] ?? "";
	// An expert may answer with the full document instead of writing the file, in which case it is adopted directly.
	if (isCompleteDocument(reply)) {
		state.html = reply;
		state.experts.built = "reply";
		return;
	}

	// A page is markup. Narration that happens to sit in the transcript is not a document: composing it
	// into <body> would put prose behind a normal-looking delivery check and ship a blank page.
	const markup = (value: string): boolean =>
		/<(section|div|main|header|footer|nav|article|aside|h1|h2|ul|p)\b/iu.test(
			value,
		);
	const body = [state.experts[designerRole] ?? ""]
		.filter((value) => markup(value))
		.join("\n");

	state.html = envelope(body, toCssVariables(tokens));

	// Only single-file targets get the fallback page: for directory targets the deliverable is the bundle,
	// and dropping a static index.html in would shadow the real build output.
	const entry = entryOf(target);
	if (entry === undefined) {
		state.html = "";
		return;
	}

	const path = join(workspace, entry);
	await mkdir(join(path, ".."), { recursive: true });
	await writeFile(path, state.html, "utf8");
	state.experts.built = entry;
}

/** Group failed findings by owner and send them back, up to maxRounds rounds. */
