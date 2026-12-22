import type { DesignTemplate } from "../../design/templates.ts";

export function composeDesignerPrompt({
	template,
	extra = [],
}: {
	readonly template: DesignTemplate | undefined;
	readonly extra?: readonly (string | false | undefined)[];
}): string {
	return [
		"按交付目标写入文件，回复实际改动和未验证项。构建时自动添加 data-ui-id。",
		template && `# 页面类型：${template.name}\n${template.body}`,
		...(template?.craft.map((item) => `- ${item}`) ?? []),
		...extra,
	]
		.filter(Boolean)
		.join("\n");
}
