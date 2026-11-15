import { createHash } from "node:crypto";

/**
 * Prompt cache attribution.
 *
 * If the prefix of the composed prompt changes every round, the model's prompt cache misses entirely
 * and every repair pays for tens of thousands of tokens again. The trick is crude but effective: hash each
 * section and the whole block, then record whether the prefix changed and which section caused it.
 */
export interface PromptSection {
	readonly name: string;
	readonly text: string;
}

export interface PromptFingerprint {
	/** Hash of the whole block: the only input to the reuse decision. */
	readonly hash: string;
	/** Per-section hashes: attribution only, never part of the hit decision. */
	readonly sections: Readonly<Record<string, string>>;
}

export function fingerprint(
	sections: readonly PromptSection[],
): PromptFingerprint {
	const hashes: Record<string, string> = {};
	for (const section of sections) {
		hashes[section.name] = digest(section.text);
	}

	return {
		hash: digest(sections.map((section) => section.text).join("\u0000")),
		sections: hashes,
	};
}

/** Name the sections that broke the prefix; an empty array means nothing changed. */
export function drift(
	previous: PromptFingerprint | undefined,
	current: PromptFingerprint,
): readonly string[] {
	if (previous === undefined) return [];
	if (previous.hash === current.hash) return [];

	const changed = new Set<string>();
	for (const [name, hash] of Object.entries(current.sections)) {
		if (previous.sections[name] !== hash) changed.add(name);
	}
	for (const name of Object.keys(previous.sections)) {
		if (current.sections[name] === undefined) changed.add(name);
	}

	return [...changed].sort();
}

/** Split the system prompt into attributable sections. The order must stay stable. */
export function splitPrompt(prompt: string): readonly PromptSection[] {
	const parts = prompt.split("\n---\n").map((part) => part.trim());
	return parts.map((text, index) => ({
		name: sectionName(text, index),
		text,
	}));
}

function sectionName(text: string, index: number): string {
	const heading = /^#\s+(.+)$/mu.exec(text)?.[1];
	if (heading !== undefined) return heading.trim().slice(0, 40);
	return `section-${index}`;
}

function digest(text: string): string {
	return createHash("sha256").update(text).digest("hex").slice(0, 16);
}
