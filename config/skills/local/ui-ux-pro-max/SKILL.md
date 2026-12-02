---
name: ui-ux-pro-max
description: UI UX Pro Max 视觉设计参考。UI 视觉阶段需要比较页面布局风格、图表类型或可访问性交互时使用。适合运营工作台、数据看板和复杂表单，遵循当前项目已确认的设计系统。
license: MIT
compatibility: Python 3 standard library for local search
metadata:
  source: https://github.com/nextlevelbuilder/ui-ux-pro-max-skill
  upstream-revision: a242a3ed43da69dd0bcf265f54a6082111ec1988
---

# UI UX Pro Max 视觉设计参考

UI 视觉阶段遇到布局、图表或交互的具体问题时，使用本地检索补充视觉规格。其它阶段按原职责执行。

1. 先读当前需求、UX 结构和项目设计系统。能直接依据现有规范解决的问题，不重复检索。
2. 读取本轮视觉交接列出的 `design/ux-advice.md`。仍有明确问题时，把具体问题概括为简短英文关键词，选一个域补充检索。示例路径替换为提示中给出的技能目录绝对路径。

   ```bash
   python3 -B "<技能目录>/scripts/advise.py" --domain style "enterprise dashboard grid clear visual hierarchy"
   python3 -B "<技能目录>/scripts/advise.py" --domain chart "time series compare two trends line chart"
   python3 -B "<技能目录>/scripts/advise.py" --domain ux "form validation keyboard focus error"
   ```

3. 结合页面任务判断结果是否适用。在视觉规格里只保留能解释具体取舍的建议，例如趋势对比使用折线、手机端合并列、错误就近标注。结果为空时直接依据项目规范设计。
4. 品牌色、字体、Logo、组件和图标使用当前设计系统已确认的规范。外部建议不覆盖业务结构，也不引入额外的字体、图标库或图表依赖。

上游采用 BM25 在本地资料中检索。本适配保留其检索实现及布局风格、图表和 UX 规则数据，按提交版本固定，运行检索无需模型 API 或额外 Python 包。上游许可证见 LICENSE.txt。
