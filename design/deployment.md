# 部署形态

一个服务进程同时提供 API、SSE 和构建好的前端（`apps/web/dist`）。没有桌面壳，也没有第二个业务进程。

```bash
bun install
bun run build
bun run start                    # bun packages/backend/src/modes/http/main.ts
# 可选：bun run start -- --host 127.0.0.1 --port 4310 --workers 4 --config rendering.config.ts
```

开发时用 `bun run dev` 同时起后端和 Vite；需要分开时用 `bun run dev:server` 和 `bun run dev:web`。

## 单文件可执行程序

`bun run compile`（在仓库根目录直接执行 `bun compile` 也会运行同一脚本）用 Bun 的 AOT `bun compile` 把后端入口打成 `dist/rendering-server`，并在同目录放置 pi 图片工具需要的 `photon_rs_bg.wasm` 以及 PDF 文字提取需要的 `pdfjs/`（PDF.js CMaps 和标准字体）。构建传入 `--aot-allow-code-from-disk`，因为运行时要动态加载工作区的 `rendering.config.ts` 和磁盘上的扩展。可执行程序不内嵌工作区资源，启动时通过 `--root` 指向包含配置和工作区数据的目录（默认当前目录）：

```bash
bun run build
bun run compile
# 在仓库根目录启动，前端由 apps/web/dist 提供
./dist/rendering-server --root . --port 4310 --workers 4
# 或在任意目录指向已有工作区
./dist/rendering-server --root /srv/rendering
```

部署时把 `dist/rendering-server`、`dist/photon_rs_bg.wasm` 和 `dist/pdfjs/` 一起分发，`pdfjs/` 必须与可执行文件同级。`--root` 目录需要包含 `rendering.config.ts`、`config/`（工作流、专家、技能、设计系统等产品资源）和 `apps/web/dist`（需要托管前端时）；运行状态与交付写入该目录的 `.rendering/`。

内网离线环境（GitHub 不可达、仅部分外网可访问）可直接用 `bun run offline:bundle` 生成离线包：它调用同一 `compileServer` 编译后端可执行文件，并把 `apps/web/dist`、`config/`、`rendering.config.ts`、`photon_rs_bg.wasm`、`pdfjs/`、启动脚本与 `chrome-headless-shell` 打成 tar.gz；目标机不需要 Node、pnpm、Bun 或 `node_modules`，离线模式默认交付静态 HTML。完整步骤、反向代理、SSO 身份头、镜像替换与排查见 [内网离线部署指南](./intranet-deployment.md)。

| 关注点 | 行为 |
| --- | --- |
| 监听地址 | 默认 `127.0.0.1`；对外时设 `RENDERING_ADMIN_TOKEN` 并用反向代理终止 TLS |
| 鉴权 | 每个请求都要 `Authorization: Bearer <token>` 或可信内网 SSO 身份头（`/health` 除外）；token 只存 SHA-256 哈希 |
| 本地安装 | 首次启动生成 `.rendering/projects/server-token`（0600），浏览器经 `/session` 自动取得 |
| 多用户 | 管理员 `POST /users` 创建账号并一次性返回 token；SSO 网关用户自动映射为本地账号；每个账号只看到自己的运行与项目 |
| 管理 | 用户管理与全局设置需要管理员：配置了 `RENDERING_ADMIN_TOKEN` 时用它，否则信任回环地址；启用 SSO 后回环不再自动获得管理员或引导令牌 |
| 事件流 | `POST /runs` 直接返回 SSE；`GET /runs/:id/events` 按 `Last-Event-ID` / `?since=` 从数据库回放 |
| 数据 | SQLite `.rendering/history.db`；工作区 `.rendering/projects/users/<user>/<project>`；交付快照 `.rendering/runs/<id>` |
| 并发 | 同一项目串行，不同项目并行；`maxConcurrentRuns` 限制进程总并发，`browserConcurrency` 限制 Chrome 数 |
| 多进程 | `--workers N` 或 `RENDERING_WORKERS=N` 起 N 个 worker（非 Linux 平台固定单 worker）；HTTP 由 `Bun.serve` 直接提供服务，Linux 下启用 `reusePort` 分摊连接，源码与编译后的可执行程序都支持 supervisor 拉起 worker；运行归属靠数据库租约，任何 worker 都能接管 |
| 静态资源 | 前端从 `apps/web/dist` 托管，HTML `no-store`、带哈希资源 `immutable`，支持 gzip / brotli |
| 日志 | `RENDERING_LOG=debug|info|warn|error`（默认 info），单行写 stderr，密钥统一走 `utils/redact.ts` |
| 关闭 | `SIGINT`/`SIGTERM` 停止接收新任务并等当前任务收尾 |

日志只记运行生命周期与失败原因，不记 prompt、模型输出和令牌；网关错误、超时、取消分别记 `run interrupted` / `run failed`。

## PDF 附件解析

PDF 文字提取在进程内由 `unpdf`（内置 serverless PDF.js）完成，不依赖系统 `pdftotext`、Poppler 或外部进程。中文等需要预定义 CMap 的 PDF 使用 `pdfjs-dist` 提供的 `cmaps` 和 `standard_fonts`：源码运行时从 `node_modules/pdfjs-dist` 读取，`bun run compile` 会将其复制到 `dist/pdfjs/`（离线包中位于 `bin/pdfjs/`），部署编译产物时保持该目录与可执行文件同级。Word `.docx` 附件由 `core/documents/outline.ts` 在进程内按 OOXML 解析段落与标题，同样不依赖外部程序。扫描件尚不支持 OCR。

## 浏览器

浏览器检查只需要 Blink 的渲染、布局和 CDP，不需要完整 Chrome 的界面，因此服务只用 `chrome-headless-shell`。浏览器由 `puppeteer-core` 管理，二进制装在 puppeteer 缓存里（`~/.cache/puppeteer`，Windows 为 `%LOCALAPPDATA%\puppeteer`，可用 `PUPPETEER_CACHE_DIR` 改），服务启动时读取缓存里最新的构建：

```bash
bun run setup:browser        # bun scripts/setup-browser.mjs：用已安装的 @puppeteer/browsers，支持镜像与已有缓存
```

准备机可设置 `PUPPETEER_DOWNLOAD_BASE_URL` 指向内部 Chrome for Testing 镜像，或直接复制已有缓存（`PUPPETEER_CACHE_DIR` / `bun run offline:bundle --browser-cache <目录>`）。目标机用别处的二进制时设 `PUPPETEER_EXECUTABLE_PATH`（服务端会校验文件存在后直接使用）；缓存里没有 shell 时检查会直接说明，而不是悄悄改用别的浏览器。

进程只保留一个浏览器：`puppeteer-core` 通过 `--remote-debugging-pipe` 连接，每次检查新建独立的 browser context（cookie、存储、缓存不跨检查），空闲 5 分钟后退出。折叠屏、横竖屏、截图与 axe 检查共用同一套 CDP 代码。

## 环境变量

| 变量 | 作用 |
| --- | --- |
| `RENDERING_ADMIN_TOKEN` | 管理员凭据；设置后回环地址也不再自动获得管理权限 |
| `RENDERING_WORKERS` | worker 数量，默认 `min(4, 核数/2)`；`--workers` 优先 |
| `RENDERING_WORKER_ID` | 单个 worker 的稳定标识，主进程自动分配；手动多进程部署时自行指定且不可重复 |
| `RENDERING_RUNS` | 每个 worker 的并发运行上限（`maxConcurrentRuns`） |
| `RENDERING_IMPECCABLE_BINARY` | 可选，预装的 Impeccable 4.13.0 检测器可执行文件的绝对路径。专家复核前扫描本轮构建的 HTML，把发现交给质量专家核实。未配置或执行失败时，任务记录会说明原因并继续专家复核。 |
| `RENDERING_BROWSERS` | 每个 worker 的浏览器池上限（`browserConcurrency`） |
| `PUPPETEER_EXECUTABLE_PATH` / `PUPPETEER_CACHE_DIR` | 浏览器可执行文件与 puppeteer 缓存位置；设置前者时直接使用该二进制并校验存在，否则用缓存里最新的 `chrome-headless-shell` |
| `RENDERING_DB` / `RENDERING_OUT` | 数据库与工作区位置 |
| `RENDERING_LOG` | 日志级别 |
| `RENDERING_OFFLINE` | `1` 开启内网离线模式：禁用技能市场/GitHub 查询、只开放静态 HTML 交付、设置 pi 离线默认值；离线包启动脚本默认开启 |
| `RENDERING_ALLOW_BUILD_TARGETS` | 仅在已额外准备前端构建环境与内部 npm 镜像时设为 `1`，放开离线模式下的 React/Vue 交付目标 |
| `RENDERING_SSO_HEADER` / `RENDERING_SSO_SECRET_HEADER` / `RENDERING_SSO_SECRET` / `RENDERING_TRUSTED_PROXIES` | 统一身份认证网关注入身份头的钩子与代理信任配置，见内网部署指南 |
| `RENDERING_SSO_ADMIN_HEADER` / `RENDERING_SSO_ADMIN_VALUE` | 网关注入管理员标记的头与匹配值 |

## 多 worker 的边界

- 运行状态在 SQLite：`owner` + `lease_until`，心跳 5s、租约 30s。owner 停止心跳后，其他 worker 会把该运行标为失败，不会重复执行。
- 同一项目同一时刻只有一个活动运行，由领取语句本身保证（`NOT EXISTS` 同项目活跃运行）；`dist` 与 ledger 仍然只有一个写者。
- 暂停的运行会释放租约，任何 worker 都能 `POST /runs/:id/resume`。
- 取消写入 `cancel_requested`，持有租约的 worker 在下一次心跳看到后中止。
- `GET /runs/:id/events` 从数据库回放，因此 SSE 断线重连可以落到任意 worker。

## 已知缺口

- 设计令牌已可通过 `POST /import/tokens` 上传内容并落盘返回相对路径；技能目录的后端只读目录选择器在浏览器端仍不可用，需由管理员配置或通过技能库管理。
- PostgreSQL/pgvector 多模态向量知识库（文本/截图向量、OCR、RRF 融合排名、Skill 引用登记与规范同步更新/回滚）、项目成员级授权、完整慧燕 OIDC/SAML 登录流程与容器级隔离执行环境尚未内置；当前离线部署提供的是工作区 SQLite FTS5 本地知识库（版本发布/回滚、项目可见性与运行级版本快照）、身份头钩子、工作区隔离与反向代理/系统服务模板。

## 进程托管

任务状态在 SQLite，产物在工作区，进程本身不持有不可恢复的状态。所以可以直接用 systemd / launchd / 容器托管 `bun run start` 或编译后的可执行程序，重启后历史仍可读。

- 单实例：同一 `.rendering` 目录可以有多个 worker，但必须由同一个 cluster 主进程管理，或自行保证 `RENDERING_WORKER_ID` 唯一。
- 多 worker 依赖 Linux 的 `SO_REUSEPORT`；部署目标为 Linux，非 Linux 开发环境建议用 `--workers 1`。
- 健康检查：`GET /health`。
- 日志：stderr 交给托管方收集，不要额外写文件。
