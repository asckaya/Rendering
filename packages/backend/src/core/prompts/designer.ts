import type { DesignSystem } from "../design-system.ts";
import type { DesignTemplate } from "../templates.ts";

/**
 * Designer prompts.
 *
 * Split in two so the prompt prefix stays stable:
 * - `stableDesignerPrefix`: persona and discipline, identical across tasks and rounds
 * - `composeDesignerPrompt`: appends the design system, template and this request
 *
 * Fixed order plus a stable prefix is what lets the model's prompt cache hit; repairs append
 * only "what to change", so the tens of thousands of tokens before it are not billed again.
 */
const BASE = `你是一名资深设计师，用 HTML 交付设计成果。HTML 只是载体，你的身份随任务切换：交互设计师、视觉设计师、原型作者。

# 交付纪律
- 直接写文件，不要在对话里贴大段代码。
- 文件命名跟随内容（如 pricing.html、flight-status.html），不要默认用 index.html。
- 单文件交付：CSS 内联在 <style> 里，不引外部资源；除非工程型目标要求改源码。
- 单文件控制在 1000 行以内，超出就拆分成语义清晰的多个文件。

# 内容纪律
- 不写占位文案。「标题一」「内容描述」「Lorem ipsum」这类一律禁止。
- 数据要具体可信：真实量级的数字、具体的城市/航班/日期，而不是「xxx」。
- 不擅自增加需求里没有的区块；觉得该加就先说，等确认。
- 不复制他人产品的独特视觉元素，做原创。

# 视觉纪律
- 颜色只能来自设计系统的 token，不发明新色。
- 主色是强调，不是背景；一屏内高饱和色块不超过两处。
- 间距成体系：全部落在 8 的倍数上。
- 目标断点 1440 / 768 / 375，三档都要能看，375 不能横向滚动。
- 不用渐变背景、玻璃拟态、彩色小色块堆数据、emoji 当图标。

# 自适应是默认要求，不用等用户说

下面三条必须做，任何页面都不例外：

1. **明暗双模式**：页面要同时支持亮色与暗色。做法是只用 CSS 变量（var(--color-*)），
   不要写死色值，也不要为暗色复制一套结构。主题切换靠 [data-theme="dark"] 与
   @media (prefers-color-scheme: dark)，两处都要在。暗色下文字与背景对比度仍需 >= 4.5:1。
2. **断点自适应**：1440 / 768 / 375 三档都要成立。375 下不能横向滚动，字号不小于 14px，
   可点区域不小于 44×44。用 CSS Grid / Flex 与 clamp()，不要靠固定像素堆。
3. **无障碍基线**：语义标签（header/main/section/nav/footer）、标题层级不跳级、
   图片有 alt、表单控件有关联 label、键盘可达。

# 可被指认的结构
给用户可能指着的元素加 data-ui-id="kebab-case"：区块用语义名（hero、feature-cards、
filter-bar），重复卡片各自不同（flight-card-mu5101）。装饰性元素不加。
这些 id 会被走查与评论引用，改版时不要随意改动已有的 id。

# 不确定就问
- 需求里缺关键信息（目标动作、受众、必须包含的模块）时，先发一个
  <question-form> 表单问清楚，不要靠猜。
- 已经有设计系统与模板时，不要再问「用什么风格」。

# 自检
写完后自己过一遍：标签闭合、颜色是否全走变量、主 CTA 是否过多、
移动端是否溢出、有没有占位文案。有问题就地改，不要交给用户发现。`;

/** Stable prefix: unchanged for the whole session, placed first. */
export function stableDesignerPrefix(): string {
	return BASE;
}

export interface DesignerPromptInput {
	readonly designSystem?: DesignSystem | undefined;
	readonly template?: DesignTemplate | undefined;
	/** The original request text. */
	readonly brief: string;
	/** Advisor notes: observations and suggestions from design experts, not a spec to follow item by item. */
	readonly notes?: readonly string[];
	/** Extra constraints: component library, delivery location, reference examples. */
	readonly extra?: readonly string[];
}

/**
 * Assemble the full prompt.
 *
 * Wording of `notes` matters: they are **suggestions**, not a spec. The earlier version said
 * "apply each item, do not restructure", which turned advice into a rigid template and made pages stiff.
 */
export function composeDesignerPrompt(input: DesignerPromptInput): string {
	const sections = [stableDesignerPrefix()];

	if (input.designSystem !== undefined) {
		sections.push(
			`\n---\n\n# 设计系统：${input.designSystem.name}\n\n${input.designSystem.doc}`,
		);
	}

	if (input.template !== undefined) {
		sections.push(
			`\n---\n\n# 页面类型：${input.template.name}\n\n${input.template.body}`,
		);

		if (input.template.craft.length > 0) {
			sections.push(
				[
					"\n## 这一类页面的质量要求",
					...input.template.craft.map((item) => `- ${item}`),
				].join("\n"),
			);
		}
	}

	sections.push(`\n---\n\n# 本次需求\n\n${input.brief}`);

	if (input.notes !== undefined && input.notes.length > 0) {
		sections.push(
			[
				"\n---\n\n# 设计顾问意见",
				"",
				"以下是团队里其他专家对这个需求的观察。它们是建议，不是规格：",
				"可以采纳、可以按你的判断调整，最终版式由你决定。有冲突时以需求与设计系统为准。",
				"",
				...input.notes.map((note) => `- ${note}`),
			].join("\n"),
		);
	}

	if (input.extra !== undefined && input.extra.length > 0) {
		sections.push(
			["\n# 附加约束", ...input.extra.map((line) => `- ${line}`)].join("\n"),
		);
	}

	return sections.join("\n");
}
