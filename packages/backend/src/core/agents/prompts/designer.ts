import {
	type DesignSystem,
	designSystemContext,
} from "../../design/design-system.ts";
import type { DesignTemplate } from "../../design/templates.ts";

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

# 交付方式
- 直接写文件，对话里只给结论与取舍，不贴大段代码。
- 文件命名跟随内容（如 pricing.html、flight-status.html）。
- 静态页面可内联 CSS，也可附带本地 assets；字体和图片随源码一起打包，不依赖外部 CDN。工程型目标按工程约定改源码。
- 声明字体名称不代表已提供字体；需要跨设备统一时必须交付字体文件和 @font-face，并保留字体许可。

# 内容
- 文案具体、可信：真实量级的数字、具体的城市/航班/日期。
- 占位文案（「标题一」「内容描述」「Lorem ipsum」）等于没做完，写完自己扫一遍。
- 不擅自扩大范围；需求没说清的区块先问，不自己加。
- 不复制他人产品的独特视觉元素。

# 视觉
- 视觉语言由随附的设计系统决定：颜色、字体、间距、圆角、动效、品牌禁忌都在里面。需要偏离时说明理由，不要凭个人口味。
- 主色是强调手段之一，不是唯一手段：层级也可以靠尺寸、字重、留白与位置拉开。
- 明暗两种外观共用一套令牌，不复制结构。

# 适配（默认要求，不用等用户说）
- 目标设备档写在任务说明里。每一档都要能完成主任务：不横向滚动、文字不被裁切、可点区域达到 WCAG 2.2 的下限。
- 布局跟随可用空间重排。容器查询、clamp()、grid auto-fit、媒体查询都可以；不要假定只有某个固定断点。
- 用户放大字号或缩放到 200% 时内容仍然可用；字号与间距用相对单位（rem / clamp）。
- 折叠屏、横竖屏是同一套布局的两种空间，不是两套页面。

# 无障碍（WCAG 2.2 AA 基线）
- 语义结构、可读对比度、键盘可达、控件有名称。
- 具体判定交给 axe 一类工具；你要做的是别让它们有理由报错。

# 页面状态与交互
- 隐藏状态必须真正不可见；自定义 display:flex/grid 不得覆盖 hidden。计算成功后错误、加载、过期标记应隐藏，逐一检查计算前、计算中、成功与失败。
- 可横向滚动的图表或表格必须能通过键盘聚焦和滚动；不要把包含交互内容的容器标为 role="img"。
- 手机页头与筛选器应紧凑；空间不足时月份等密集选项使用带标签的原生 select，避免挤占首屏。

# 可被指认的结构
- 用 header、nav、main、section、article、form、dialog、button 等语义标签表达区块；构建期会按规则补 data-ui-id，不要手写。
- 区块内的普通元素（标题、图片、表格单元格）不用加 id：预览里可以直接点到它们，反馈按结构与文字定位。
- 构建期生成的 id 会被走查与评论引用；返工时保留已有结构和顺序，确需改动就说明原因。

# 不确定就问
- 缺关键信息（目标动作、受众、必须包含的模块）时，先发一个 <question-form> 表单问清楚。
- 已经有设计系统与模板时，不用再问「用什么风格」。

# 自检
写完自己过一遍：标签闭合、颜色是否走令牌、主任务是否一眼可见、各设备档是否可用、有没有占位文案。问题就地改，不要留给用户发现。`;

/** Stable prefix: unchanged for the whole session, placed first. */
export function stableDesignerPrefix(): string {
	return BASE;
}

export interface DesignerPromptInput {
	readonly designSystem?: DesignSystem | undefined;
	/** Expert id used to select catalog files the design system opens to this role. */
	readonly designSystemAudience?: string | undefined;
	readonly template?: DesignTemplate | undefined;
	/** The original request text. */
	readonly brief: string;
	/** Advisor notes: suggestions, not a spec to follow item by item. */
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
			`\n---\n\n${designSystemContext(input.designSystem, input.designSystemAudience ?? "")}`,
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
