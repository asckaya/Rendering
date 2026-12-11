# 部署形态

一个服务进程同时提供 API、SSE 和构建好的前端（`apps/web/dist`）。没有桌面壳，也没有第二个业务进程。

```bash
pnpm install
pnpm build
pnpm start                       # node packages/backend/dist/modes/http/main.mjs
# 可选：pnpm start -- --host 127.0.0.1 --port 4310 --workers 4 --config rendering.config.ts
```

开发时用 `pnpm dev` 同时起后端和 Vite；需要分开时用 `pnpm dev:server` 和 `pnpm dev:web`。

| 关注点 | 现在的行为 |
| --- | --- |
| 监听地址 | 默认 `127.0.0.1`；对外时设 `RENDERING_ADMIN_TOKEN` 并用反向代理终止 TLS |
| 鉴权 | 每个请求都要 `Authorization: Bearer <token>`（`/health` 除外）；token 只存 SHA-256 哈希 |
| 本地安装 | 首次启动生成 `.rendering/projects/server-token`（0600），浏览器经 `/session` 自动取得 |
| 多用户 | 管理员 `POST /users` 创建账号并一次性返回 token；每个账号只看到自己的运行与项目 |
| 管理 | 用户管理与全局设置需要管理员：配置了 `RENDERING_ADMIN_TOKEN` 时用它，否则信任回环地址 |
| 事件流 | `POST /runs` 直接返回 SSE；`GET /runs/:id/events` 按 `Last-Event-ID` / `?since=` 从数据库回放 |
| 数据 | SQLite `.rendering/history.db`；工作区 `.rendering/projects/users/<user>/<project>`；交付快照 `.rendering/runs/<id>` |
| 并发 | 同一项目串行，不同项目并行；`maxConcurrentRuns` 限制进程总并发，`browserConcurrency` 限制 Chrome 数 |
| 多进程 | `--workers N` 或 `RENDERING_WORKERS=N` 起 N 个 worker；运行归属靠数据库租约，任何 worker 都能接管 |
| 静态资源 | 前端从 `apps/web/dist` 托管，HTML `no-store`、带哈希资源 `immutable`，支持 gzip / brotli |
| 日志 | `RENDERING_LOG=debug|info|warn|error`（默认 info），单行写 stderr，密钥统一走 `utils/redact.ts` |
| 关闭 | `SIGINT`/`SIGTERM` 停止接收新任务并等当前任务收尾 |

日志只记运行生命周期与失败原因，不记 prompt、模型输出和令牌；网关错误、超时、取消分别记 `run interrupted` / `run failed`。

## PDF 附件解析

PDF 文字提取和对应的集成测试依赖服务端 Poppler 的 `pdftotext`，它不由 `pnpm install` 安装。Ubuntu / Debian 部署前执行：

```bash
sudo apt-get update
sudo apt-get install --yes --no-install-recommends poppler-utils
pdftotext -v
```

其他系统同样需要安装 Poppler 并将 `pdftotext` 放入服务进程的 `PATH`。GitHub CI 在运行质量检查前安装此系统依赖；测试使用真实 PDF 解析，不跳过该检查。扫描件尚不支持 OCR。

## 浏览器

浏览器检查只需要 Blink 的渲染、布局和 CDP，不需要完整 Chrome 的界面，因此服务默认使用 `chrome-headless-shell`（`pnpm setup:browser` 安装到 `@puppeteer/browsers` 缓存，服务会自动发现该缓存里最新的构建）。显式指定时用 `CHROME_HEADLESS_SHELL_PATH`，只有找不到 shell 时才回退到本机 Chrome：

```bash
pnpm setup:browser          # npx @puppeteer/browsers install chrome-headless-shell@stable --path <缓存目录>
```

实测同一台机器、同一份浏览器检查：完整 Chrome 约占 893 MB RSS、测试 15.0 s；headless shell 约占 272 MB RSS、测试 3.1 s。折叠屏、横竖屏、截图与 axe 检查都仍由同一套 CDP 代码完成。

服务默认使用无头 shell 后，本仓库实测：常驻进程从 7 个、545 MB 降到 2 个、85 MB；只做导航加截图的一次检查从 225 ms 降到 95 ms；含 7 个设备配置、横竖屏、样式审计与截图的完整检查从约 1050 ms 降到约 990 ms（结论一致：12 条发现、1 条 fail）。

服务进程只保留一个浏览器：CDP 走 `--remote-debugging-pipe`，每次检查新建一个独立的 browser context（cookie、存储、缓存不跨检查），空闲 5 分钟后退出，每 50 次检查换一个新进程。启动耗时因此只付一次——一次完整检查里启动约占 0.5 s（3.4 s → 2.9 s）；空闲浏览器常驻约 550 MB（完整 Chrome），所以小内存机器仍应装 headless shell。1 GB 以下的内存不要跑完整 Chrome 的常驻池，用 headless shell 或把 `browserConcurrency` 调成 1。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `RENDERING_ADMIN_TOKEN` | 管理员凭据；设置后回环地址也不再自动获得管理权限 |
| `RENDERING_WORKERS` | worker 数量，默认 `min(4, 核数/2)`；`--workers` 优先 |
| `RENDERING_WORKER_ID` | 单个 worker 的稳定标识，cluster 自动分配；手动多进程部署时自行指定且不可重复 |
| `RENDERING_RUNS` | 每个 worker 的并发运行上限（`maxConcurrentRuns`） |
| `RENDERING_IMPECCABLE_BINARY` | 可选，预装的 Impeccable 4.13.0 检测器可执行文件的绝对路径。专家复核前扫描本轮构建的 HTML，把发现交给质量专家核实。未配置或执行失败时，任务记录会说明原因并继续专家复核。 |
| `RENDERING_BROWSERS` | 每个 worker 的浏览器池上限（`browserConcurrency`） |
| `CHROME_PATH` / `CHROME_HEADLESS_SHELL_PATH` | 浏览器可执行文件；默认用 `chrome-headless-shell`（含 `@puppeteer/browsers` 缓存自动发现），没有时回退到本机 Chrome |
| `RENDERING_DB` / `RENDERING_OUT` | 数据库与工作区位置 |
| `RENDERING_LOG` | 日志级别 |

## 多 worker 的边界

- 运行状态在 SQLite：`owner` + `lease_until`，心跳 5s、租约 30s。owner 停止心跳后，其他 worker 会把该运行标为失败，不会重复执行。
- 同一项目同一时刻只有一个活动运行，由领取语句本身保证（`NOT EXISTS` 同项目活跃运行）；`dist` 与 ledger 仍然只有一个写者。
- 暂停的运行会释放租约，任何 worker 都能 `POST /runs/:id/resume`。
- 取消写入 `cancel_requested`，持有租约的 worker 在下一次心跳看到后中止。
- `GET /runs/:id/events` 从数据库回放，因此 SSE 断线重连可以落到任意 worker。

## 还缺的一件事

**文件导入**：设计令牌与技能目录现在要求后端可读的本地路径。浏览器只能上传内容，需要 `POST /import/tokens` 之类的端点接收内容、由后端落盘并返回相对路径。

## 进程托管

任务状态在 SQLite，产物在工作区，进程本身不持有不可恢复的状态。所以可以直接用 systemd / launchd / 容器托管 `pnpm start`，重启后历史仍可读。

- 单实例：同一 `.rendering` 目录可以有多个 worker，但必须由同一个 cluster 主进程管理，或自行保证 `RENDERING_WORKER_ID` 唯一。
- 健康检查：`GET /health`。
- 日志：stderr 交给托管方收集，不要额外写文件。
