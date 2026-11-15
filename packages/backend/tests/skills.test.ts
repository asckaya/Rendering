import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
	describeSkills,
	indexSkills,
	loadSkills,
	parseSkill,
} from "../src/core/skill-registry.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

const SKILLS_DIR = join(workspaceRoot(), "skills");

describe("parseSkill", () => {
	it("parses frontmatter and body", () => {
		const skill = parseSkill(
			[
				"---",
				"name: demo",
				"description: 一个演示技能",
				"---",
				"",
				"# 正文",
			].join("\n"),
			"/tmp/demo",
		);

		expect(skill.meta.name).toBe("demo");
		expect(skill.meta.description).toBe("一个演示技能");
		expect(skill.body).toBe("# 正文");
	});

	it("missing frontmatter throws", () => {
		expect(() => parseSkill("# 没有元信息", "/tmp/bad")).toThrow(
			/frontmatter/u,
		);
	});

	it("an invalid name throws", () => {
		const source = ["---", "name: Bad_Name", "description: x", "---"].join(
			"\n",
		);
		expect(() => parseSkill(source, "/tmp/bad")).toThrow(/技能元信息无效/u);
	});
});

describe("loadSkills", () => {
	it("recursive discovery is sorted", async () => {
		const skills = await loadSkills(SKILLS_DIR);

		expect(skills.length).toBeGreaterThanOrEqual(4);
		expect(skills.map((skill) => skill.meta.name)).toEqual([
			"extract-design-system",
			"frontend-design",
			"web-artifacts-builder",
			"webapp-testing",
		]);
	});

	it("indexed skills are retrievable by name", async () => {
		const index = indexSkills(await loadSkills(SKILLS_DIR));

		expect(index.get("frontend-design")?.meta.license).toContain("LICENSE");
	});
});

describe("describeSkills", () => {
	it("emits only name and description", async () => {
		const digest = describeSkills(await loadSkills(SKILLS_DIR));

		expect(digest).toContain("frontend-design");
		expect(digest).toContain("distinctive");
		expect(digest).not.toContain("## Design principles");
	});
});
