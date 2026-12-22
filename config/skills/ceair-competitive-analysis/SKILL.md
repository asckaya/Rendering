---
name: ceair-competitive-analysis
description: 围绕指定产品与参考对象开展竞品分析，逐项说明可借鉴、需调整或不适用及理由，排出优先级，并输出可编辑竞品分析 PPT 所需的结构化结果与报告。
metadata:
  design-systems: "eastern"
  version: "1.0.0"
  publisher: "rendering-ceair"
  authority: "东航 UX 数字员工需求 V2.1+ 竞品分析要求；竞品事实仅来自本轮提供的资料或可核实来源"
---

# 竞品分析

## 目标

回答「哪些做法可以借鉴、哪些需要调整、哪些不适用，以及为什么」，并给出改进建议与优先级。不要编造竞品数据、截图、用户量或未提供的结论。

## 证据边界

- 只把本轮需求、附件、项目资料或明确可核实的来源当作事实依据；来源不足时写进「待确认项」。
- 内网离线环境无法访问外网时，明确说明「本轮未联网核验」，请业务人员补充竞品资料；不要用记忆冒充实时调研。
- 每个判断都要能对应到具体做法、理由和适用条件。

## 输出结构

分两步写入文件：

1. 先生成结构化 JSON：`documents/competitive-analysis.json`，严格使用以下结构（不要加注释或代码块）：

```json
{
  "title": "报告标题",
  "summary": "总体结论",
  "items": [
    {
      "product": "参考产品或方案名称",
      "practice": "具体做法",
      "verdict": "adopt | adapt | reject",
      "reason": "借鉴、调整或不适用及理由",
      "priority": "high | medium | low",
      "applicable": "在什么业务条件或角色下适用",
      "source": "来源或待确认"
    }
  ],
  "pending": ["影响结论的待确认项"]
}
```

- `items` 至少 3 条，覆盖至少 2 个参考对象或对比维度。
- `verdict` 只能是 `adopt`（可借鉴）、`adapt`（需调整）、`reject`（不适用）；`priority` 只能是 `high`、`medium`、`low`。
- 不适用项也要写清理由与适用条件，不能省略。
- `pending` 没有内容时输出空数组。

2. 等程序根据 JSON 生成 `documents/competitive-analysis.md` 和 `documents/competitive-analysis.pptx`，不要自行重复生成同名文件。若输入不足以形成有依据的分析，应在 JSON 中保留 `pending` 并诚实说明限制。
