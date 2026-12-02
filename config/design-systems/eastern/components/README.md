# 东航官网组件资料

来源为东航提供的《东方航空官网组件样式及代码包(1).zip》。每组保留静态 HTML/CSS、SVG 和效果图，供生成专家参考及复用。

| 分类 | 组件 | 适用场景 | HTML | 效果图 |
| --- | --- | --- | --- | --- |
| 日历与日期 | 往返程日历选择 | 去程和返程、日期区间及可选状态 | [源码](date/round-trip-calendar/index.html) | [效果图](date/round-trip-calendar/reference.png) |
| 日历与日期 | 日历年份选择 | 年份列表、选中与滚动状态 | [源码](date/year-picker/index.html) | [效果图](date/year-picker/reference.png) |
| 城市与机场 | 城市搜索结果 | 搜索结果列表、城市与机场信息 | [源码](location/city-search-results/index.html) | [效果图](location/city-search-results/reference.png) |
| 城市与机场 | 国内国际城市选择 | 国内与国际切换、热门城市和机场入口 | [源码](location/city-picker/index.html) | [效果图](location/city-picker/reference.png) |
| 日历与日期 | 七天低价日历 | 邻近出行日期及价格对比 | [源码](date/low-fare-calendar/index.html) | [效果图](date/low-fare-calendar/reference.png) |
| 流程状态 | 步骤条 | 当前、已完成与后续步骤的色彩和连线 | [源码](workflow/step-progress/index.html) | [效果图](workflow/step-progress/reference.png) |
| 票价、产品与权益 | 价格条件 | 票价属性、退改规则与行李额说明 | [源码](fare/fare-conditions/index.html) | [效果图](fare/fare-conditions/reference.png) |
| 票价、产品与权益 | 优享产品选择 | 产品卡、票价权益和选购状态 | [源码](fare/premium-product-picker/index.html) | [效果图](fare/premium-product-picker/reference.png) |
| 票价、产品与权益 | 舱选产品 | 舱位、可购买权益和选购入口 | [源码](fare/cabin-product-picker/index.html) | [效果图](fare/cabin-product-picker/reference.png) |

组件 HTML 由设计稿导出，使用固定尺寸与定位，未包含运行时交互。实际页面应复用适用 SVG、状态组织和布局规则，使用业务数据、状态和响应式布局编写控件。

步骤条的航班选择、旅客信息、增值服务及支付出票图标可从源码内的标签定位。需要交付的 SVG 应复制到生成工程并保留相对路径。

## 日期组件的直接复用

[日期样式](date/calendar-visual.css)保留了原包 001 的区间与选中颜色，以及 005 的表格分隔线、票价色和弹层参数，供响应式页面直接引用。日历里的飞机和票价提示使用原包 SVG。页面组件接入真实或模拟数据时复用这些样式与素材，交互逻辑由页面实现。
