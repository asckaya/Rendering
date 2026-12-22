import { shadcnFiles } from "./shadcn.ts";
import type { UiKit } from "./types.ts";

const shadcn: UiKit = {
	id: "shadcn",
	title: "shadcn/ui（React）",
	targets: ["react-vite"],
	dependencies: {},
	files: shadcnFiles,
	guidance: [
		"优先组合 src/components/ui/card.jsx 中的 Card、CardHeader、CardTitle、CardDescription、CardContent，以及 badge.jsx 中的 Badge。",
		"本地组件已经接入 src/components/ui/design-tokens.css，沿用已准备的 Vite 工程，无需运行 shadcn CLI；保留当前项目的配色、字体和间距。",
		"Badge 可用 default、secondary、outline 三种样式，状态必须同时显示文字，不只用颜色区分。",
	],
};

/**
 * UI-kit adapter: collapses the React / Vue / ArkTS component ecosystems into one catalog.
 *
 * Each kit declares only boundaries — targets, dependency ranges, entry injection, constraints;
 * how a page is written stays with the implementation stage, and orchestration hard-codes no syntax.
 */
export const UI_KITS: readonly UiKit[] = [
	{
		id: "react-base",
		title: "React + Tailwind CSS + Base UI",
		targets: ["react-vite"],
		dependencies: {
			tailwindcss: "^4.3.5",
			"@tailwindcss/vite": "^4.3.5",
			"@base-ui/react": "^1.9.0",
		},
		vite: {
			imports: ["import tailwindcss from '@tailwindcss/vite';"],
			plugins: ["react()", "tailwindcss()"],
		},
		styles: `@import "tailwindcss";

:root {
  color-scheme: light dark;
}
`,
		guidance: [
			"技术栈：React + Vite + Tailwind CSS + Base UI；只写函数组件与 hooks，不用 class 组件、旧生命周期或 forwardRef。",
			"Tailwind CSS 已通过 @tailwindcss/vite 接入；样式写在 className 与 src/styles.css，不手写重复的按钮/输入框 CSS。",
			"优先用 Base UI 的 Dialog、Tabs、Select、Popover 等可访问原语；不要重新实现焦点陷阱、键盘导航和 aria 关系。",
			"React 的 use、useOptimistic、useActionState 在合适时使用；状态与副作用按组件边界拆分，不把所有内容堆进 App。",
		],
	},
	{
		id: "antd",
		title: "Ant Design（React）",
		targets: ["react-vite"],
		dependencies: {
			antd: "^6.7.2",
			"@ant-design/icons": "^6.3.4",
		},
		// The theme colour must be a literal colour: antd derives its palette from it and cannot consume CSS variables.
		bootstrap: `import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';

// Replace with the design system's brand-primary when the scaffold supports it.
const PRIMARY = '#1677ff';

createRoot(document.getElementById('root')).render(
  <ConfigProvider locale={zhCN} theme={{ token: { colorPrimary: PRIMARY } }}>
    <App />
  </ConfigProvider>,
);`,
		guidance: [
			"只用 antd 组件与 design token，不手写按钮 / 输入框 / 卡片样式；要改外观先改 ConfigProvider 的 theme.token。",
			"主题色在 ConfigProvider 一次性注入，组件里不出现 #hex、rgb() 字面量——颜色统一来自 design-tokens。",
			"布局用 antd 的 Flex / Row+Col，不自造栅格；间距取 token 的尺寸序列，不写魔法数字。",
			"图标只走 @ant-design/icons，不混用图标字体或内联 SVG。",
		],
	},
	{
		id: "radix-lucide",
		title: "Radix UI + Lucide（React）",
		targets: ["react-vite"],
		dependencies: { "radix-ui": "1.8.1", "lucide-react": "1.84.0" },
		guidance: [
			"用 radix-ui 的 Dialog、DropdownMenu、Tabs 或 Tooltip 实现所需交互，保留焦点管理、键盘操作和可访问名称。",
			"Radix 提供交互基础，组件样式由本轮设计系统的令牌定义。统一补齐默认、悬停、聚焦、选中及禁用状态，窄屏确保控件可操作。",
			"通用图标从 lucide-react 按名称导入，统一大小和线宽。纯装饰图标设 aria-hidden，只有图标的按钮需提供可访问名称。",
			"品牌 Logo 及项目专属图形优先使用本轮获准的素材。字体、色彩和状态样式以已确认的品牌及项目规范为准。",
		],
	},
	{
		id: "radix-phosphor",
		title: "Radix UI + Phosphor Icons（React）",
		targets: ["react-vite"],
		dependencies: { "radix-ui": "1.8.1", "@phosphor-icons/react": "2.1.10" },
		guidance: [
			"按需使用 radix-ui 的 Dialog、Tabs、DropdownMenu 等，保留键盘操作和焦点返回。",
			"从 @phosphor-icons/react 按名称导入所需图标，普通操作用 regular，指标卡和空状态可用 duotone。装饰图标隐藏语义，纯图标按钮要有可访问名称。",
			"专属图形优先使用本轮提供的品牌素材。通用图标的颜色、尺寸取本轮设计令牌。",
		],
	},
	shadcn,
	{
		...shadcn,
		id: "shadcn-recharts",
		title: "shadcn/ui + Recharts（React 数据看板）",
		dependencies: { recharts: "3.11.3", "react-is": "^19.0.0" },
		guidance: [
			...shadcn.guidance,
			"需要展示趋势或分布时才使用 Recharts。ResponsiveContainer 的父容器需有明确高度和可收缩宽度，数据单位和图表标题要可读。",
			"图表主色取 var(--color-brand-primary)，数值和状态同时用文字或表格表达。提供空数据状态。",
		],
	},
	{
		id: "element-plus",
		title: "Element Plus（Vue）",
		targets: ["vue-vite"],
		dependencies: {
			"element-plus": "^2.14.9",
		},
		bootstrap: `import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/dist/index.css';

createApp(App).use(ElementPlus, { locale: zhCn }).mount('#app');`,
		guidance: [
			"整包 app.use(ElementPlus) 注册，不逐个 import 组件文件，避免样式重复与版本漂移。",
			"改主色只覆写 CSS 变量 --el-color-primary 及其 light-x 派生变量，不覆写 .el-button 等内部选择器。",
			"中后台页面优先 ElForm / ElTable / ElDialog，表单校验走 rules，不手搓校验函数。",
		],
	},
	{
		id: "vant",
		title: "Vant（Vue 移动端）",
		targets: ["vue-vite"],
		dependencies: {
			vant: "^4.10.2",
		},
		bootstrap: `import { createApp } from 'vue';
import Vant from 'vant';
import 'vant/lib/index.css';

createApp(App).use(Vant).mount('#app');`,
		guidance: [
			"移动端专用：按 375 基线设计，用 Vant 的 rem / vw 适配，字号与间距不写死 px。",
			"主色覆写 CSS 变量 --van-primary-color，其余风格调变量，不改 .van-* 内部类。",
			"只用 Vant 的移动组件（NavBar / Tabs / Tabbar / Cell），不引入桌面型表格与弹窗。",
		],
	},
	{
		id: "arkui",
		title: "ArkUI（ArkTS / 鸿蒙）",
		targets: ["arkts"],
		// System components ship with the HarmonyOS SDK and add no npm dependency.
		dependencies: {},
		guidance: [
			"只用声明式 ArkUI 系统组件（Column / Row / List / Button），不引第三方 UI 库，也不生成 DOM / CSS。",
			"颜色、字号、圆角一律引用资源 $r('app.color.brand_primary') 这类引用，不在 .ets 里写 #hex 字面量。",
			"一屏一个 @Entry @Component 页面，状态用 @State / @Prop 驱动，不手写 DOM 操作。",
			"跨终端适配用 GridRow / GridCol 与断点，不按固定 375 宽度排版。",
		],
	},
];

/** Look up a kit by id; unknown ids return undefined and the caller decides the fallback. */
export function resolveUiKit(id: string): UiKit | undefined {
	return UI_KITS.find((kit) => kit.id === id);
}

/**
 * Default kit for a target. React projects get Tailwind + Base UI unless the caller
 * explicitly selects another React kit; HTML/Vue/ArkTS keep their own defaults.
 */
export function resolveUiKitFor(
	targetId: string,
	id?: string,
): UiKit | undefined {
	const name = id ?? (targetId === "react-vite" ? "react-base" : undefined);
	if (name === undefined) return;
	const kit = resolveUiKit(name);
	if (!kit?.targets.includes(targetId))
		throw new Error(`组件库 ${name} 不支持交付目标 ${targetId}`);
	return kit;
}
