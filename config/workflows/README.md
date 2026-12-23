# Workflow configuration

One YAML file per expert team. Editing these files changes orchestration without touching TypeScript.

## What you can change

| Field | Effect |
| --- | --- |
| `plugin` | registered executor, default `page`; an unknown id fails at run start |
| `engine: langgraph` | use a checkpointed graph while keeping pi as the expert runtime |
| `steps[].dependsOn` / `read` / `write` | prerequisite nodes and resource dependencies |
| `steps[].retrySafe` | explicit idempotence eligibility for automatic retries |
| `approvalBefore` | pause before an enabled step for explicit human confirmation (graph engine only) |
| `steps[].enabled` | temporarily disable a step |
| `steps` order | execution order |
| `steps[].role` | which expert executes the step |
| `steps[].model` | per-step model override |
| `steps[].tools` | local tool selection within the stage's permissions |
| `steps[].skills` / `mcp` | attached skills and external tools |
| `steps[].instructions` | extra requirements added to the prompt |
| `steps[].params` | step parameters such as `maxRounds` |

## Constraints

- `kind` must be one of `internal | agent | checks | browser | repair | deliver`.
- `classify`, `match-skills` and `route-demand` are the decision steps: the first plans stages, the
  second validates the router's skill picks against `config/skills/`, the third applies
  `config/policies/demand-routing.yaml`. Leaving `route-demand` out disables this manual-handoff policy.
- Device widths come from `config/devices.json` (built-in presets when absent); they are not a step
  parameter.
- Step `id` values must be unique.
- A malformed file fails fast and names the offending line and field.


## 实际调度与持续会话

`page.yaml` 和 `adaptive-page.yaml` 都使用 LangGraph 调度，pi 只负责专家独立会话及工具执行。普通 YAML 未指定图引擎时仍使用基本执行器。

```mermaid
flowchart TD
  A[本轮指令 + 项目累计记忆 + 上轮不可变源码] --> B[任务模式与技能匹配]
  B --> C[恢复上一版 / 建立本轮账本]
  C --> D[业务准备]
  C --> E[品牌准备]
  D --> F[UX 结构]
  E --> F
  F --> G[UI 视觉]
  G --> H[确认 / 按影响范围重排 / 停止]
  H --> I[前端实现或局部返工]
  I --> J[构建 + 自动检查 + 独立复核]
  J --> K[按负责人有限返工并复测]
  K --> L[待验收草稿预览]
  L --> M[确认交付并保存记忆、源码和 ZIP]
  L --> K
```

### 专家上下文

每次调用使用独立的 Pi 内存会话。系统指令包含专家职责、步骤约束和可用工具的边界。任务消息按顺序提供适用的设计资料、技能契约、累计需求和本步骤的交接要求。路由只接收分类任务与候选技能目录。

模型请求遇到可恢复的断流、临时限流或网关错误时，Pi 在同一会话内最多重试 5 次，依次等待 2、4、8、16、30 秒。工作台在失败的轮次显示重试序号和等待时间。取消任务会中断等待。请求重试保留已完成的工具结果，不重跑整个步骤。上下文溢出由会话压缩机制单独处理。

上下文压缩的触发原因、执行状态、压缩前后的估算量和是否续跑记录在 `agent:compaction` 事件中。压缩估算量不计入模型用量，不在事件中保存内部摘要或网关错误原文。

Pi 只索引本轮匹配并授权的技能。模型可通过 `read` 按需读取冻结的 `SKILL.md`。工作流从检查点中的 `skillPlan` 恢复各阶段选择。

分类结果必须是包含 `kind`、`mode`、非空 `stages` 和 `reason` 的 JSON 对象。`skills` 可省略。解析失败或阶段无效时以 `INVALID_ROUTE` 结束。只读模式不安装依赖、不构建、不修改项目源码。复核仅接受含 `findings` 数组的 JSON 对象，最多三条。空数组表示未发现问题，缺失或无效的报告需要人工确认。

### 页面专家权限

- 运行接入用户答复渠道时，每个模型会话都能调用 `ask`，包括路由、只读复核和返工。同一运行内的表单依次展示，不同运行独立等待。等待期间暂停该节点的执行计时。回答返回提问会话并写入任务说明和后续步骤的累计需求。
- 路由没有文件和浏览器权限。业务、品牌准备只读资料，工作流保存交接。复核报告由工作流保存到 `review/review.md`。
- `ls`、`grep`、`read` 可查阅工作区和本轮授权的技能、设计系统和规范资料。所选设计系统可用 `design-systems/<id>` 或 `config/design-systems/<id>` 访问，目录只展示本阶段获准使用的内容。
- `text` 在 `path` 指定的授权目录内用 `|`、`&&`、`||` 组合只读文本命令。比如将 `path` 设为 `design-systems/eastern/components`，将 `command` 设为 `cat *.html | grep 'data-component' | awk '{print $1}'`。只允许 `2>/dev/null` 重定向。管道使用隔离的内存文件系统，跳过链接、`.git` 和嵌套的 `node_modules`。页面专家没有通用 Bash 或 Node 执行权限。
- React 和 Vue 工程的实现、修复和复核可查阅 `src/`、项目配置，以及 `node_modules/<包名>/` 下实际安装的源码、编译文件和类型。以实际安装版本为准。pnpm 间接依赖可从项目内的 `node_modules/.pnpm/node_modules/` 查看。
- 页面实现和代码修复不开放浏览器。专家按需用 `diagnose` 检查 `paths` 指定的 HTML（含内联 CSS 和 JS）、CSS、JS、MJS 或 JSX，一次最多 20 个文件。外链文件需显式列出。诊断只报告语法问题及行列，不执行代码。完成必要检查后直接交接，不循环自检。
- 正式构建与 `verify-browser` 由平台执行。React 和 Vue 使用命令沙箱内工程自带的 Vite。HTML、React 和 Vue 的只读复核可通过 `browser` 授权的 Playwright MCP 打开本轮 `dist/` 预览，按需复现交互问题。
- UX、UI 的 `write` 和 `edit` 只可写各自的交接文件。只有设计文档任务可用明确授权的设计服务和外部 MCP 连接。
- 实现和代码修复只可写静态页的 `dist/`、React 或 Vue 的 `src/`、ArkTS 的 `entry/src/main/ets/`。静态页以 `dist/index.html` 为入口，其余文件由模型自由组织，使用相对路径引用。`import_asset` 可复制授权的同扩展名素材，或用 `marker` 替换源码里唯一的占位符。
- `write` 覆盖文件，`append` 按顺序追加 UTF-8 原文，不自动换行，文件不存在时创建。`edit` 的替换都匹配同一份原文，任一项缺失、歧义或重叠则整次不写入。修正后直接重试整组。
- 静态 HTML 写完且素材导入后，可对每个改动的 HTML 文件调用一次 `format_html`，只传 `path`。工具使用内置 Prettier 格式化 HTML 和内联样式、脚本，缩进 2 空格，目标行宽 100。格式化失败或内容未变时不写入。
- 本地工具按步骤配置、专家配置、阶段默认值的顺序取第一个已声明的列表，再与当前任务的权限取交集。空列表禁用本地工具。通配符、工具修饰符和额外工具名不能扩大权限。`read` 和 `write` 资源声明用于调度和交接。
- 同一专家连续三次用相同参数执行同一只读工具并得到相同结果，或同一调用连续三次返回相同错误时，当前会话以 `TOOL_LOOP` 停止。判定使用完整参数和结果，保留调用记录。

### 计划与执行

- 任务总时限默认关闭（`timeoutMs: 0`）；只有显式配置正数才启用。解除旧任务限制会同时关闭其冻结的总时限。

- `steps[].dependsOn` 明确先决节点；未配置时沿用前一步作为依赖。依赖必须存在、启用且无环。`concurrency` 限制同时执行的图节点数。
- Router 根据本轮指令选择 create / modify / inspect / research 和专家阶段；历史需求用于保留约束，不当成本轮必须全部重做。未选择阶段有真实跳过记录。
- 业务、品牌准备是独立 Agent 调用，默认分别复用 UX/UI 专家的配置，只允许读取工具；产出分别写入 `design/business.md` 和 `design/brand.md`，再汇合交给 UX。需要专属业务专家时可更换相应 `role`；当前配置没有伪装成已注册的财务专家。
- 并行节点使用独立状态副本；汇合时合并不冲突的字段。声明的写入路径、其他节点输入及状态写入发生冲突时明确报错，不采用最后写入覆盖。页面源码的写入与返工依照依赖串行执行。
- 默认的 `page` / `adaptive-page` 不配置节点时长、工具次数或输出字数上限，正常生成不会因这些人为配额中断。自定义专家团仍可显式使用 `budget` 设置 `timeoutMs`、`maxTools`、`maxOutputChars`、`retries`。只有声明 `retrySafe: true` 的节点才允许自动重试，且只重试明确可重试的外部错误；逻辑、配置错误不自动重试。显式配额超限保存检查点并请求人工处理。暂停的旧任务可通过 `POST /runs/:id/remove-execution-limits` 解除节点配额和总时限；此操作持久化到任务快照，不自动运行模型，也不更换原始专家、需求或已完成检查点。工具预算会终止运行中的调用，不能撤销已经发生的工具副作用。
- 每次尝试有真实 start / fail / retry / done 事件。并行输出、重试和跳过在工作台中分别记录，不模拟百分比。
- 默认关闭额外五视角评审团，以独立复核加自动检查为基线。可显式启用该节点，并同时更新依赖。

### 人工确认、重排与恢复

- 设计确认卡片支持确认、停止、补充要求或“修改方案”。影响范围可多选、自定义输入；确定的范围映射为需要失效的节点及其后继。未受影响的结果复用，修改后的方案重新确认。
- 检查后先发布带“待验收草稿”标记的独立快照，可预览真实页面与报告；尚未发出 run:done，也不覆盖项目正式交付。可确认交付、停止或授权额外一轮有上限的修复。用户接受不等于检查通过，未通过项不改成绿色。
- 回答按内容与需求版本生成表单标识，写入成功发生在接口返回之前。重复、过期和错任务表单不能继续运行；恢复仅复用同一表单的回答。
- 等待确认时保存 `.rendering/runs/<id>/execution.json` 和 `graph.sqlite`，释放项目执行锁；等待不计入有效执行预算。每个任务的可写工程位于项目的 `.runs/<id>`，不会互相覆盖。
- 服务重启后图任务恢复为 paused，历史页面展示确认/恢复卡片；用户明确继续后才恢复未完成节点。HTTP `POST /runs/:id/resume` 与工作台的重试调用同一服务。已保存完成节点不会重复调用专家；中断时未完成的外部操作仍须保证幂等。
- 执行快照冻结专家、Skill 内容及其参考文件、品牌/模板/策略和模型目录。密钥继续从独立凭据服务读取，不复制进执行快照。

### 记忆、源码与版本

- 同一项目的后续输入默认接续最近一次会话；选择历史任务后继续输入会从该任务分支。显式“新建设计”开始新会话。
- 原始要求、历次补充、确认时的修改和任务选项保存在每轮的 `conversation.json`。后续默认追加；明确取消或替换的语义交由当前需求规划处理，不因未再提及就删除。
- 读取上一版经过哈希校验的不可变交付，恢复其中的 `source/` 工程文件；HTML 与设计文档放在本轮的只读参考目录。不会把项目目录里的任意残留文件当作上一版。
- 导出 ZIP 包含实际生成的工程源码和交付文件。源码不包含依赖目录、构建缓存、隐藏文件或 `.env` 等凭据文件。旧历史若未保存源码，只能复用当时实际保存的页面和资料。
- 不同项目隔离；新会话清空本轮上下文而不删除旧历史。当前累计文本超过 180,000 字符会明确要求整理或新开会话，不会静默截断最早需求。没有声称具备无限上下文或跨所有项目的个人记忆。

### 验证

`scheduler.test.ts` 验证真实并发汇合、冲突、预算、重试和依赖失效；`graph-service.test.ts` 验证跨重启恢复、记忆、项目隔离与新会话；`full-scheduling.test.ts` 走默认专家团的并行准备、人工修改视觉、草稿验收、接续增加功能和只读检查。它们使用受控运行时，不调用真实模型；实际生成质量和提速幅度需要另外进行同一需求的真实模型对照。

### 返工复用与定向复核

返工按页面、源码和资源的内容指纹判断是否发生实际变化。只有设计交接或协作记录变更时不重复构建、浏览器检查和模型复核；保留上一轮真实检查结果并停止空转。设计与实现问题同时存在时，先修订对应设计文档，再由实现专家一次性落实，避免同轮重复调用。模型复核只检查本轮问题及相邻回归，未涉及且需人工确认的问题继续保留。修复结果按负责人分别记录。专家实际写入的完整设计文件不会被最终聊天摘要覆盖。


## Runtime registration

`plugin` names an executor in `packages/backend/src/workflows/registry.ts`. The registry only
knows ids and a narrow build context; it does not import page, CEAir or artifact names. A new
workflow adds a plugin and registers it, rather than adding another branch to `run-execution.ts`.
The bundled `page` plugin still owns its page steps, roles and `page.html` contract; those names
are not requirements of the engine or of the question service. `code-revision` is a second
registered plugin and is selected by the runner instead of a `revision ? ... : ...` branch.
