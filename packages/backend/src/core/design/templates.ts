import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Design templates.
 *
 * Inspired by OpenDesign: a template is not an empty skeleton to fill in, but a
 * **description of how to build this kind of page plus a finished example**. The model reads
 * the description, studies the example and decides the layout details itself.
 *
 * Directory convention: `config/design-templates/<id>/{SKILL.md, example.html}`
 */
export interface DesignTemplate {
	readonly id: string;
	readonly name: string;
	/** One line on when to use it, also used for automatic selection. */
	readonly description: string;
	/** Keywords that trigger this template when matching a request. */
	readonly triggers: readonly string[];
	/** prototype / deck / document / mobile。 */
	readonly mode: string;
	/** Quality bar this template demands. */
	readonly craft: readonly string[];
	/** Body: workflow, layout requirements, self-checks. */
	readonly body: string;
	/** Finished example (optional). */
	readonly example?: string;
	readonly dir: string;
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/u;

/** Parse template metadata: only the fields we actually use, ignore the rest. */
/** Parse template metadata: only the fields we actually use, ignore the rest. */
export function parseTemplateSource(
	id: string,
	source: string,
	dir: string,
): DesignTemplate {
	const match = FRONTMATTER.exec(source);
	if (!match) throw new Error(`模板缺少 frontmatter：${dir}`);

	const [, raw = "", body = ""] = match;
	const meta = parseFrontmatter(raw);

	return {
		id: typeof meta.name === "string" && meta.name.length > 0 ? meta.name : id,
		name: typeof meta.title === "string" ? meta.title : id,
		description:
			typeof meta.description === "string" ? meta.description.trim() : "",
		triggers: Array.isArray(meta.triggers) ? meta.triggers.map(String) : [],
		mode: typeof meta.mode === "string" ? meta.mode : "prototype",
		craft: Array.isArray(meta.craft) ? meta.craft.map(String) : [],
		body: body.trim(),
		dir,
	};
}

/**
 * Choose a template from the request: most keyword hits wins.
 *
 * With no hits fall back to landing-page, which fits most "build a page" requests.
 */
export function pickTemplate(
	templates: readonly DesignTemplate[],
	input: string,
	fallback = "landing-page",
): DesignTemplate | undefined {
	const text = input.toLowerCase();

	const scored = templates
		.map((template) => ({
			template,
			score: template.triggers.filter((trigger) =>
				text.includes(trigger.toLowerCase()),
			).length,
		}))
		.sort((a, b) => b.score - a.score);

	const best = scored[0];
	if (best !== undefined && best.score > 0) return best.template;

	return templates.find((template) => template.id === fallback) ?? templates[0];
}

export async function loadTemplate(
	root: string,
	id: string,
): Promise<DesignTemplate | undefined> {
	const dir = join(root, id);
	const source = await readFile(join(dir, "SKILL.md"), "utf8").catch(
		() => undefined,
	);
	if (source === undefined) return undefined;

	const template = parseTemplateSource(id, source, dir);

	const example = await readFile(join(dir, "example.html"), "utf8").catch(
		() => undefined,
	);
	return example === undefined ? template : { ...template, example };
}

export async function loadTemplates(
	root: string,
): Promise<readonly DesignTemplate[]> {
	const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
	const ids = entries
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name);

	const templates: DesignTemplate[] = [];
	for (const id of ids) {
		const template = await loadTemplate(root, id);
		if (template !== undefined) templates.push(template);
	}
	return templates;
}

/** Also write the example file into the project so the model has a concrete reference. */
export async function materializeExample(
	template: DesignTemplate,
	workspace: string,
): Promise<string | undefined> {
	if (template.example === undefined) return undefined;

	const relative = `reference/${template.id}.example.html`;
	const path = join(workspace, relative);
	await mkdir(join(path, ".."), { recursive: true });
	await writeFile(path, template.example, "utf8");
	return relative;
}

/** Minimal YAML subset parser: enough here, no extra dependency. */
function parseFrontmatter(raw: string): Record<string, unknown> {
	const result: Record<string, unknown> = {};
	let currentKey = "";

	for (const line of raw.split("\n")) {
		const indent = line.length - line.trimStart().length;

		// List item: `  - "xxx"`
		const item = /^\s*-\s+(.*)$/u.exec(line);
		if (item?.[1] !== undefined && currentKey.length > 0) {
			const value = item[1].trim().replace(/^["']|["']$/gu, "");
			const existing = result[currentKey];
			result[currentKey] = Array.isArray(existing)
				? [...existing, value]
				: [value];
			continue;
		}

		if (indent > 0) continue;

		const pair = /^([\w-]+):\s*(.*)$/u.exec(line);
		if (pair?.[1] === undefined) continue;

		currentKey = pair[1];
		const value = (pair[2] ?? "").trim();
		if (value.length === 0 || value === "|") continue;

		// Inline array: `triggers: [home, landing-page]`
		const inline = /^\[(.*)\]$/u.exec(value);
		if (inline?.[1] !== undefined) {
			result[currentKey] = inline[1]
				.split(",")
				.map((item) => item.trim().replace(/^["']|["']$/gu, ""))
				.filter((item) => item.length > 0);
			continue;
		}

		result[currentKey] = value.replace(/^["']|["']$/gu, "");
	}

	return result;
}
