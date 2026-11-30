import type { UiKit } from "./types.ts";

/**
 * UI-kit adapter: collapses the React / Vue / ArkTS component ecosystems into one catalog.
 *
 * Each kit declares only boundaries — targets, dependency ranges, entry injection, constraints;
 * how a page is written stays with the implementation stage, and orchestration hard-codes no syntax.
 */
export const UI_KITS: readonly UiKit[] = [
	{
		id: "antd",
		title: "Ant Design 5（React）",
		targets: ["react-vite"],
		dependencies: {
			antd: "^5.0.0",
			"@ant-design/icons": "^5.0.0",
		},
		// The theme colour must be a literal colour: antd derives its palette from it and cannot consume CSS variables.
		bootstrap: `import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';

createRoot(document.getElementById('root')!).render(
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
		id: "element-plus",
		title: "Element Plus（Vue 3）",
		targets: ["vue-vite"],
		dependencies: {
			"element-plus": "^2.0.0",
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
		title: "Vant 4（Vue 3 移动端）",
		targets: ["vue-vite"],
		dependencies: {
			vant: "^4.0.0",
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
