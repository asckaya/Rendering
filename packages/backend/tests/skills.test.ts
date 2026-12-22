import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { PRODUCT_DIRS } from "../src/core/config/product-dirs.ts";
import {
	describeSkills,
	indexSkills,
	loadSkills,
	parseSkill,
} from "../src/core/skills/skill-registry.ts";
import { workspaceRoot } from "../src/workspace-root.ts";

const SKILLS_DIR = join(workspaceRoot(), PRODUCT_DIRS.builtinSkills);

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
	it("recursive discovery is sorted by path", async () => {
		const skills = await loadSkills(SKILLS_DIR);

		const names = skills.map((skill) => skill.meta.name);
		expect(names).toContain("frontend-design");
		expect(names).toContain("information-architecture");
		expect(names).toContain("ui-ux-pro-max");
		const paths = skills.map((skill) => join(skill.dir, "SKILL.md"));
		expect(paths).toEqual([...paths].sort());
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
