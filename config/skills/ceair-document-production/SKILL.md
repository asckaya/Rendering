---
name: ceair-document-production
description: 将 Word 文档或用户提供的文稿整理为可编辑 PPT 提纲，套用东航模板配色与版式，保留标题层级、正文要点和待确认项，输出可编辑 .pptx。
metadata:
  design-systems: "eastern"
  version: "1.0.0"
  publisher: "rendering-ceair"
  authority: "东航 UX 数字员工需求 V2.1+ 文档制作与图文转换要求；正式公司级 PPT 模板以甲方提供为准"
---

# 文档制作与 Word 转可编辑 PPT

## 工作方式

- 如果本轮附件包含 `.docx` 文件，程序会直接解析 Word 标题与正文并转换为可编辑 PPT，不需要重新抄写整份文档。
- 如果没有 Word 附件，先根据用户需求和附件资料写出完整演示提纲 `documents/outline.md`，程序再把它转换为可编辑 `.pptx`。

## 提纲格式（没有 Word 附件时）

使用 Markdown：

```markdown
# 演示标题
一句话副标题（可选）

## 第一页标题
- 要点一
- 要点二

## 第二页标题
- 要点一
```

## 质量要求

- 每页聚焦一个主题，每页 3–8 个要点，避免把大段正文原样堆在幻灯片上。
- 保留来源、数据单位和「待确认」标记；不编造未提供的业务数据、政策或结论。
- 生成的 `.pptx` 是可编辑文本与形状，不把整页做成图片。
- 模板使用 `config/ppt-templates/` 下的东航模板配置；正式公司级 `.potx` 模板接入后按同一提纲输出。
