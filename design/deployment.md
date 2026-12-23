# 部署形态

服务支持 Linux 和 macOS，使用统一的 POSIX 路径和 Bash 命令。默认由一个进程同时提供 API、SSE 和构建好的前端（`apps/web/dist`）。

```bash
bun install
bun run build
bun run start                    # bun packages/backend/src/modes/http/main.ts
# Linux 多进程部署示例
bun run start -- --host 127.0.0.1 --port 4310 --workers 4 --config rendering.config.ts
```

开发时用 `bun run dev` 同时起后端和 Vite；需要分开时用 `bun run dev:server` 和 `bun run dev:web`。

## 单文件可执行程序

`bun run compile`（在仓库根目录直接执行 `bun compile` 也会运行同一脚本）用 Bun 的 AOT `bun compile` 把后端入口打成 `dist/rendering-server`，并在同目录放置 pi 图片工具需要的 `photon_rs_bg.wasm` 以及 PDF 文字提取需要的 `pdfjs/`（PDF.js CMaps 和标准字体）。构建传入 `--aot-allow-code-from-disk`，因为运行时要动态加载工作区的 `rendering.config.ts` 和磁盘上的扩展。可执行程序不内嵌工作区资源，启动时通过 `--root` 指向包含配置和工作区数据的目录（默认当前目录）：

```bash
bun run build
bun run compile
# 在仓库根目录启动，前端由 apps/web/dist 提供
./dist/rendering-server --root . --port 4310
# 或在任意目录指向已有工作区
./dist/rendering-server --root /srv/rendering
```

部署时把 `dist/rendering-server`、`dist/photon_rs_bg.wasm`、`dist/playwright/` 和 `dist/pdfjs/` 一起分发，保持同级目录结构。`--root` 目录需要包含 `rendering.config.ts`、`config/`（工作流、专家、技能、设计系统等产品资源）和 `apps/web/dist`（需要托管前端时）；运行状态与交付写入该目录的 `.rendering/`。

| 关注点 | 行为 |
| --- | --- |
| 监听地址 | 默认 `127.0.0.1`；对外时设 `RENDERING_ADMIN_TOKEN` 并用反向代理终止 TLS |
| 鉴权 | 每个请求都要 `Authorization: Bearer <token>`（`/health` 除外）；token 只存 SHA-256 哈希 |
| 本地安装 | 首次启动生成 `.rendering/projects/server-token`（0600），浏览器经 `/session` 自动取得 |
| 多用户 | 管理员 `POST /users` 创建账号并一次性返回 token；每个账号只看到自己的运行与项目 |
| 管理 | 用户管理与全局设置需要管理员：配置了 `RENDERING_ADMIN_TOKEN` 时用它，否则信任回环地址 |
| 事件流 | `POST /runs` 直接返回 SSE；`GET /runs/:id/events` 按 `Last-Event-ID` / `?since=` 从数据库回放 |
| 数据 | SQLite `.rendering/history.db`；工作区 `.rendering/projects/users/<user>/<project>`；交付快照 `.rendering/runs/<id>` |
| 并发 | 同一项目串行，不同项目并行；`maxConcurrentRuns` 限制进程总并发，`browserConcurrency` 限制 Chrome 数 |
| 多进程 | 显式设置 N > 1 时由 `Bun.serve` 启用 `reusePort` 共享固定端口，运行归属由数据库租约管理 |
| 静态资源 | 前端从 `apps/web/dist` 托管，HTML `no-store`、带哈希资源 `immutable`，支持 gzip / brotli |
| 日志 | `RENDERING_LOG=debug|info|warn|error`（默认 info），单行写 stderr，密钥统一走 `utils/redact.ts` |
| 关闭 | `SIGINT`/`SIGTERM` 停止接收新任务并等当前任务收尾 |

日志只记运行生命周期与失败原因，不记 prompt、模型输出和令牌；网关错误、超时、取消分别记 `run interrupted` / `run failed`。

## PDF 附件解析

PDF 文字提取在进程内由 `unpdf`（内置 serverless PDF.js）完成，不依赖系统 `pdftotext`、Poppler 或外部进程。中文等需要预定义 CMap 的 PDF 使用 `pdfjs-dist` 提供的 `cmaps` 和 `standard_fonts`：源码运行时从 `node_modules/pdfjs-dist` 读取，`bun run compile` 会将其复制到 `dist/pdfjs/`，部署编译产物时保持该目录与可执行文件同级。扫描件尚不支持 OCR。

## 浏览器

浏览器检查使用 `puppeteer-core` 管理的 `chrome-headless-shell`。服务从缓存目录 `~/.cache/puppeteer` 读取最新构建，可用 `PUPPETEER_CACHE_DIR` 指定其他位置。

```bash
bun run setup:browser        # bunx puppeteer browsers install chrome-headless-shell
```

用别处的二进制时设 `PUPPETEER_EXECUTABLE_PATH`；缓存里没有 shell 时检查会直接说明，而不是悄悄改用别的浏览器。

自动检查复用进程内的一个浏览器。`puppeteer-core` 通过 `--remote-debugging-pipe` 连接，每次检查新建独立的 browser context（cookie、存储、缓存不跨检查），空闲 5 分钟后退出。折叠屏、横竖屏、截图与 axe 检查共用同一套 CDP 代码。

只读复核专家可通过 Playwright MCP 检查构建产物。部署需要 Node 和上述浏览器，框架工程还需要 pnpm 和命令沙箱依赖。编译脚本将 Playwright CLI 及其运行库放入 `dist/playwright/`。每次复核会话使用独立的临时目录、预览端口、请求校验值和内存浏览器上下文。浏览器只访问对应的本地页面，页面使用离线 CSP。预览进程在首次打开时占用本 worker 的浏览器额度，和自动检查共用队列，会话结束后释放。多进程的总并发上限为 worker 数乘以各自的额度。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `RENDERING_ADMIN_TOKEN` | 管理员凭据；设置后回环地址也不再自动获得管理权限 |
| `RENDERING_WORKERS` | worker 数量，取正整数，默认 1，`--workers` 优先 |
| `RENDERING_WORKER_ID` | 单个 worker 的稳定标识，主进程自动分配；手动多进程部署时自行指定且不可重复 |
| `RENDERING_RUNS` | 每个 worker 的并发运行上限（`maxConcurrentRuns`） |
| `RENDERING_IMPECCABLE_BINARY` | 可选，预装的 Impeccable 4.13.0 检测器可执行文件的绝对路径。专家复核前扫描本轮构建的 HTML，把发现交给质量专家核实。未配置或执行失败时，任务记录会说明原因并继续专家复核。 |
| `RENDERING_BROWSERS` | 浏览器总预算（`browserConcurrency`），各 worker 均分并向上取整，至少 1 个 |
| `PUPPETEER_EXECUTABLE_PATH` / `PUPPETEER_CACHE_DIR` | 浏览器可执行文件与 puppeteer 缓存位置；默认用缓存里最新的 `chrome-headless-shell` |
| `RENDERING_DB` / `RENDERING_OUT` | 数据库与工作区位置 |
| `RENDERING_LOG` | 日志级别 |

## 多 worker 的边界

- 运行状态在 SQLite：`owner` + `lease_until`，心跳 5s、租约 30s。owner 停止心跳后，其他 worker 会把该运行标为失败，不会重复执行。
- 同一项目同一时刻只有一个活动运行，由领取语句本身保证（`NOT EXISTS` 同项目活跃运行）；`dist` 与 ledger 仍然只有一个写者。
- 暂停的运行会释放租约，任何 worker 都能 `POST /runs/:id/resume`。
- 取消写入 `cancel_requested`，持有租约的 worker 在下一次心跳看到后中止。
- `GET /runs/:id/events` 从数据库回放，因此 SSE 断线重连可以落到任意 worker。

## 已知缺口

设计令牌与技能目录要求后端可读的本地路径；浏览器只能上传内容，需要 `POST /import/tokens` 一类端点接收内容、落盘并返回相对路径。

## 进程托管

任务状态在 SQLite，产物在工作区，进程本身不持有不可恢复的状态。所以可以直接用 systemd / launchd / 容器托管 `bun run start` 或编译后的可执行程序，重启后历史仍可读。

- 单实例：同一 `.rendering` 目录可以有多个 worker，但必须由同一个 cluster 主进程管理，或自行保证 `RENDERING_WORKER_ID` 唯一。
- [Bun 的多进程端口分流](https://bun.com/guides/http/cluster)依赖 Linux 的 `SO_REUSEPORT`。macOS 请保留单进程默认值。
- 健康检查：`GET /health`。
- 日志：stderr 交给托管方收集，不要额外写文件。
