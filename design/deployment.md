# 部署形态

两种跑法共用同一套服务：Electron 把后端嵌进主进程，B/S 把后端作为独立进程。

## 纯后端（B/S）

```bash
pnpm install
pnpm serve                       # node packages/backend/src/modes/http/main.ts
# 可选：--host 127.0.0.1 --port 4310 --config rendering.config.ts
```

| 关注点 | 现在的行为 |
| --- | --- |
| 监听地址 | 默认仅本机；绑定 `0.0.0.0` 前必须先解决多用户与鉴权，见下 |
| 写操作鉴权 | `POST/PUT/DELETE` 需要 `Authorization: Bearer <token>`；token 首次启动生成在 `.rendering/server-token`（0600） |
| 读操作 | 保持开放，方便本地调试；对外暴露时需要收紧 |
| 事件流 | SSE，`GET /runs/:id/events`；取消走 `POST /runs/:id/cancel` |
| 数据 | SQLite `.rendering/history.db`；产物 `.rendering/projects/<project>`；交付快照 `.rendering/runs/<id>` |
| 并发 | 同一项目串行（项目锁），不同项目并行；ledger 与 dist 都是单写者 |
| 日志 | `RENDERING_LOG=debug|info|warn|error`（默认 info），单行写 stderr，密钥统一走 `utils/redact.ts` |
| 关闭 | `SIGINT`/`SIGTERM` 停止接收新任务并等当前任务收尾 |

日志只记运行生命周期与失败原因，不记 prompt、模型输出和令牌；网关错误、超时、取消分别记 `run interrupted` / `run failed`。

## 还缺的三件事（做 B/S 之前必须补）

1. **静态托管**：后端目前只提供 API 与预览子域，没有托管 renderer。需要在 `modes/http` 增加 `apps/desktop/dist` 的静态服务与 SPA 回退。
2. **浏览器取 token**：开发期靠 Vite 代理注入，生产需要一个引导页或一次性链接把 token 交给前端，之后由前端存内存并随写请求发送。
3. **文件导入**：设计令牌与技能目录现在要求后端可读的本地路径。浏览器只能上传内容，需要 `POST /import/tokens` 之类的端点接收内容、由后端落盘并返回相对路径。

## 鉴权边界

- 单用户本机：现状足够（token 在本地文件，只有本机进程能读）。
- 多用户或对外：token 单一且长期有效，必须换成会话级鉴权，并且读接口也要鉴权；不要直接绑 `0.0.0.0`。
- 预览用 `*.localhost` 子域隔离产物，CSP 已放行；依赖浏览器把 `*.localhost` 解析到本机。

## 进程托管

无状态部分都不在进程里：任务状态在 SQLite，产物在工作区。所以可以直接用 systemd / launchd / 容器托管 `pnpm serve`，重启后历史仍可读。

- 单实例：同一 `.rendering` 目录只能有一个后端进程（SQLite 与工作区都是单写者）。
- 健康检查：`GET /health`。
- 日志：stderr 交给托管方收集，不要额外写文件。

## 两种形态的差别

| | Electron | 纯后端 |
| --- | --- | --- |
| 前端加载 | 主进程加载打包后的 renderer | 浏览器访问后端托管的静态页面（待补） |
| 本地路径选择 | 原生对话框返回绝对路径 | 上传内容或服务端列举（待补） |
| 关窗后继续跑 | 由主进程决定是否常驻 | 天然常驻，任务归服务进程 |
| 外链与导航限制 | 主进程白名单 | 只能用 `<a rel="noopener">` 与 CSP |
