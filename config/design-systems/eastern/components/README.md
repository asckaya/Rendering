# 东航旅客端 Web 组件

九个售票组件对应东方航空官网组件包的 001–009；010–011 是官网首页的快捷入口与服务提示；012 是目的地/酒店/商城共用的内容媒体卡。它们是原生 HTML/CSS/JS，没有构建步骤，也没有外部依赖。

## 目录

| 文件                | 作用                                            |
| ------------------- | ----------------------------------------------- |
| `gallery.html`      | 组件总览；每个卡片用 iframe 直接渲染真实 demo   |
| `index.json`        | 组件清单、结构/状态/键盘契约、文件路径与依赖    |
| `ui.css`            | 共享 token、基础样式与全部组件样式              |
| `ui.js`             | 共享交互层；按 `data-*` 初始化，没有框架        |
| `tokens.json`       | 颜色、字阶、间距、圆角、组件尺寸的机器可读值    |
| `0N-*.html`         | 每个组件的可运行 demo，也是该组件的 markup 参考 |
| `search-panel.html` | 组合示例，不计入基础组件                    |
| `VISUAL.md`         | 完成度规范：字阶、媒体、卡片、列数、密度与自检 |

## 组件

| 编号 | 组件                | demo                        |
| ---- | ------------------- | --------------------------- |
| 001  | 往返程日期区间      | `01-date-range.html`        |
| 002  | 年份与月份选择      | `02-year-month-picker.html` |
| 003  | 城市搜索结果        | `03-city-suggestions.html`  |
| 004  | 国内 / 国际城市选择 | `04-city-picker.html`       |
| 005  | 七天低价日历        | `05-low-fare-calendar.html` |
| 006  | 预订步骤条          | `06-progress-steps.html`    |
| 007  | 价格条件            | `07-fare-conditions.html`   |
| 008  | 优享产品选择        | `08-fare-products.html`     |
| 009  | 舱选产品            | `09-cabin-product.html`     |
| 010  | 首页快捷入口        | `10-quick-links.html`       |
| 011  | 服务提示横幅        | `11-service-notice.html`    |
| 012  | 内容媒体卡          | `12-media-card.html`        |

## 给 agent 使用

组件库不会自动进入所有专家的提示词。`references.json` 的 catalog 条目声明 `audience`，只有列出的专家会拿到路径与读取方式：

```json
{
  "path": "components/index.json",
  "audience": ["ui", "page-designer", "page-checker"]
}
```

`index.json` 的 `usage` 和每个组件的条目给出读取顺序与复制边界；其他专家不会加载整份组件库。

## 使用

1. 先读 `index.json` 的 `usage` 和所选组件条目；需要精确数值时读 `tokens.json`。
2. 复制目标 demo 中 `.ui-demo__stage` 内的组件结构；不要复制 `.ui-demo` 外壳或页面头。
3. 在页面里引入 `ui.css` 和 `ui.js`；组件按 `data-*` 自动初始化，不需要逐个 new。
4. 单文件交付时，把页面用到的 `ui.css` 规则与 `ui.js` 初始化内联，而不是保留外部请求。
5. 首页优先复用 `search-panel`、`quick-links`、`service-notice`；目的地/酒店/商城卡优先用 `media-card`。
6. 内容卡和版式先读 `VISUAL.md`；它规定完成度，不是页面模板。
7. `anatomy`、`states`、`keyboard`、`rules` 是验收条件；布局可以按任务重排，状态语义不能删。

```html
<link rel="stylesheet" href="ui.css" />
<main>
  <div class="cw-cal-demo" data-calendar-demo data-start="2026-12-04" data-end="2026-12-08"></div>
</main>
<script src="ui.js" defer></script>
```

## 边界

- 所有数据都是演示数据；没有接口、没有订单、没有锁价或出票。
- 组件包原始 HTML 是 Figma 绝对定位导出，不是可复用组件；本目录是语义化重写，不复用其定位和图标。
- `ui.js` 目前按页面单例初始化；同一页需要多个同类型实例时，应先把初始化函数改为接收根节点。
- 深色模式、字体加载与真实接口契约尚未实现。

## 企业原始组件资料

`catalog.json` 索引 `date/`、`location/`、`fare/` 和 `workflow/` 下的企业原始导出、SVG 与效果图。这些资料保留来源用于查证；生成页面优先复用上面的可运行组件。官方图形、标识和其他获准资产可按原稿提取，不得把通用重写图形称为官方素材。
