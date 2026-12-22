# 东航内网离线部署指南（Bun 单文件可执行版）

本文面向外网访问受限、GitHub 不可达的内网环境。部署形态：

- **后端打包为一个 Bun 编译的原生可执行文件**（`bun compile --no-script --aot-allow-code-from-disk`）：目标机不需要安装 Node、pnpm、Bun 或 `node_modules`，也不需要访问 GitHub、npm、skills.sh、pi.dev。
- **前端是构建好的静态文件**（`apps/web/dist`）和一个配置文件目录（`config/`），随离线包一起拷贝。
- **页面生成默认使用静态 HTML 目标**（HTML/CSS/JS 单页原型），不需要 React/Vue 构建环境，因此内网目标机不依赖前端工具链。
- **AI 页面复核需要 `chrome-headless-shell` 二进制**：准备机下载后随包提供，或目标机设置 `PUPPETEER_EXECUTABLE_PATH` 指向预装二进制。
- 模型、统一身份认证（慧燕/SSO）、PostgreSQL 等企业服务由内网提供；模型地址完全可配置，仓库不内置任何公网模型或默认厂商。

## 1. 版本与工具链约定

| 组件 | 版本/位置 | 用途 |
| --- | --- | --- |
| Bun | `.bun-version` / `package.json` → `1.5.0`（已用 `bun --version` 与打包清单记录） | 仅准备机安装依赖、构建 Web、运行测试与编译后端可执行文件；内网目标机不需要 |
| 依赖锁 | 单一 `bun.lock` | 准备机 `bun install --frozen-lockfile` 使用 |
| 浏览器 | `chrome-headless-shell` 二进制 | 页面检查只依赖 Blink + CDP，属于独立二进制 |
| 字体/设计资产 | `config/` 与 `apps/web/src` 自托管 | 工作台不加载外部字体或 CDN |

## 2. 准备机生成离线包

离线包必须**在与目标服务器相同的操作系统和 CPU 架构上构建**（可执行文件和 `chrome-headless-shell` 都是平台相关的）。例如目标机是内网 Linux x64，就在一台 Linux x64 准备机上执行：

```bash
# 准备机要求：Bun 1.5+（用于安装依赖、构建前端与编译单文件后端；可从内部镜像/公司软件源安装）。
bun --version    # 例如 1.5.0；也可用 BUN_BIN=/path/to/bun 指定

bun install --frozen-lockfile
bun run build          # 生成 apps/web/dist（生产静态前端）
bun run offline:bundle --platform linux-x64 \
  --browser-base-url https://storage.googleapis.com/chrome-for-testing-public
# 也可用公司内部 Chrome for Testing 镜像替换 --browser-base-url：
#   --browser-base-url https://mirror.ceair.example/chrome-for-testing-public
# 准备机已有浏览器缓存时可直接复制：
#   --browser-cache /path/to/puppeteer-cache
```

说明：

- `bun run offline:bundle` 调用 `scripts/compile.ts` 的 `compileServer`：通过 `bun compile --no-script --aot-allow-code-from-disk` 生成自包含服务端可执行文件，并把 pi 图片工具需要的 `photon_rs_bg.wasm`、PDF 文字提取需要的 `pdfjs/`（`cmaps/` 与 `standard_fonts/`）复制到可执行文件同级；随后把 `config/`、`rendering.config.ts`、`apps/web/dist` 与启动脚本一起打入离线包；不下载 Node、pnpm 或 Bun 到目标包中。
- 打包链路**不依赖 GitHub**：Chrome for Testing 走 `--browser-base-url` 或 `PUPPETEER_DOWNLOAD_BASE_URL`（已安装的 `@puppeteer/browsers` 直接下载），Bun 从准备机本地或内部镜像获取；`skills-lock.json` / `.agents/skills` 只是开发辅助，离线包不需要。
- 如准备机已有 `apps/web/dist` 与依赖，可传 `--skip-build` 跳过再次安装/构建。
- 确实无法获取浏览器时可用 `--skip-browser` 先产出不含浏览器的包，但目标机必须另配 `PUPPETEER_EXECUTABLE_PATH`，否则页面复核不可用。
- 只想要可执行文件和同目录运行数据、不要整包时执行 `bun run compile`（或直接 `bun compile`），默认输出 `dist/rendering-server`（Windows 为 `.exe`）、`dist/photon_rs_bg.wasm` 和 `dist/pdfjs/`；部署时三者必须保持同级，另需 `rendering.config.ts`、`config/` 与 `apps/web/dist`。

输出位于 `dist-offline/`（已 gitignore）：

```text
dist-offline/
  rendering-intranet-<version>-<platform>.tar.gz
  rendering-intranet-<version>-<platform>.tar.gz.sha256
```

离线包内布局：

```text
rendering-intranet-<version>-<platform>/
  MANIFEST.json                  # 版本、平台、Bun 版本、二进制 SHA-256、浏览器构建号
  bin/rendering-server(.exe)     # Bun 单文件后端（含服务端依赖，无需 Node/pnpm/Bun）
  bin/photon_rs_bg.wasm          # pi 图片工具 wasm（必须与可执行文件同级）
  bin/pdfjs/                     # PDF.js cmaps/ 与 standard_fonts/（与可执行文件同级）
  app/
    rendering.config.ts
    package.json
    config/                      # 工作流、专家、技能、设计系统、PPT 模板、规范、策略、本体
    apps/web/dist/               # 构建后的静态前端
  browser/                       # chrome-headless-shell 的 puppeteer 缓存目录（可选）
  deploy/intranet/
    start.sh | start.ps1         # 设置离线/浏览器环境并直接启动二进制
    smoke.sh | smoke.ps1         # 启动前自检
    rendering.env.example
    nginx.conf.example
    rendering.service.example
```

### 2.1 拷贝进内网并启动（Linux 目标机）

```bash
sha256sum -c rendering-intranet-0.1.0-linux-x64.tar.gz.sha256
tar -xzf rendering-intranet-0.1.0-linux-x64.tar.gz
cd rendering-intranet-0.1.0-linux-x64
cp deploy/intranet/rendering.env.example /etc/rendering/rendering.env
# 编辑 /etc/rendering/rendering.env：设置 RENDERING_ADMIN_TOKEN，按需配置 SSO 等
set -a; . /etc/rendering/rendering.env; set +a
deploy/intranet/smoke.sh
deploy/intranet/start.sh --host 127.0.0.1 --port 8787
```

Windows 目标机：

```powershell
Get-FileHash .\rendering-intranet-0.1.0-win-x64.tar.gz -Algorithm SHA256
tar -xzf .\rendering-intranet-0.1.0-win-x64.tar.gz
cd .\rendering-intranet-0.1.0-win-x64
Copy-Item .\deploy\intranet\rendering.env.example .\rendering.env
# 设置环境变量后：
.\deploy\intranet\smoke.ps1
.\deploy\intranet\start.ps1 --host 127.0.0.1 --port 8787
```

`start.sh` / `start.ps1` 会：

1. 检查 `bin/rendering-server(.exe)`、`bin/pdfjs/cmaps`、`app/apps/web/dist/index.html`、`app/rendering.config.ts` 存在；
2. 默认设置 `RENDERING_OFFLINE=1`、`PI_OFFLINE=1`、`PI_SKIP_VERSION_CHECK=1`、`DISABLE_TELEMETRY=1`、`DO_NOT_TRACK=1`；
3. 如果包内有 `browser/`，默认设置 `PUPPETEER_CACHE_DIR=<bundle>/browser`（不覆盖显式设置的值）；
4. 直接执行 `rendering-server --root <bundle>/app "$@"`，不经过 Node/pnpm/Bun，也没有首次联网安装步骤。

启动后 `GET /health` 返回 `{ ok, skills, offline }`，可用于探活；除 `/health`、`/session`、`/users` 外所有接口都需要鉴权。

### 2.2 单文件模式的进程边界

Bun 单文件版本在 Linux 下支持 `--workers N`（或 `RENDERING_WORKERS=N`）：主进程通过 `Bun.spawn` 重新启动当前可执行程序作为 worker，`Bun.serve` 启用 `reusePort` 分摊连接；非 Linux 平台固定启动一个 worker 并打印告警。也可手动启动多个实例，为每个实例设置不同的 `--port` 与唯一的 `RENDERING_WORKER_ID`，共享同一个 SQLite 数据库文件，由反向代理或负载均衡分发请求；运行归属由数据库租约协调。系统服务示例见 `deploy/intranet/rendering.service.example`。

## 3. 为什么默认只做静态 HTML

PPT 方案里的原型交付是 HTML/CSS/JavaScript，离线包据此把默认交付目标设为 `static-html`：

- 专家直接生成可在浏览器预览的单页 HTML/CSS/JS 文件，预览与交付使用同一版源码，不需要安装前端依赖、Vite 或前端依赖缓存。
- 离线模式（`RENDERING_OFFLINE=1`）下，工作台只开放静态 HTML 交付形式，并明确拒绝 React/Vue 目标，避免内网机器缺少前端构建环境导致任务中途失败。
- React/Vite、Vue/Vite 仍保留在源码中用于联网开发或内网已有前端构建工具链（pnpm/Node 等）与内部 npm 镜像的场景。如确要在内网启用，需由管理员准备前端构建环境、内部 npm 镜像与离线 store，并同时设置 `RENDERING_ALLOW_BUILD_TARGETS=1`；这些**不在**当前离线包内。

## 4. 外网依赖与内网替代

| 依赖/调用 | 何时触发 | 内网离线处理 |
| --- | --- | --- |
| 技能市场 `skills.sh` / GitHub 技能源 | 技能库“发现/安装/移除” | `RENDERING_OFFLINE=1` 时服务端直接返回明确离线错误，不发起网络请求。技能由管理员预置到 `config/skills/`（随包）或 `.agents/skills/`（运行时可读）；技能库“已安装”筛选仍可用。 |
| `@earendil-works/pi-coding-agent` 的 pi.dev 检查、GitHub `fd`/`rg` 下载、npm 包更新 | 专家运行时 | 启动脚本设置 `PI_OFFLINE=1`、`PI_SKIP_VERSION_CHECK=1`；工作流默认只用 `read/write/edit/bash`，不触发下载；服务端依赖已经编入单文件二进制。 |
| 模型服务 | 所有专家/文档生成 | 仓库不内置任何厂商或外网模型。管理员在“设置 → 模型与连接”或 `rendering.config.ts` 的 `models` 配置东航内网模型服务的 `baseUrl`、协议、模型 ID，密钥写入专用凭据服务 `.pi/agent/auth.json`。未配置模型时任务明确失败，不会切公网。 |
| `chrome-headless-shell` | 页面浏览器校验、截图与 AI 复核 | 准备机可用 `bun run setup:browser`（支持 `PUPPETEER_DOWNLOAD_BASE_URL` 镜像或 `--cache-dir` 已有缓存）获取，或由离线包 `browser/` 提供预下载二进制；目标机也可设置 `PUPPETEER_EXECUTABLE_PATH` 指向已安装的 shell。目标机需准备 Chromium 运行库与中文字体；缺失时检查明确报错，不静默通过。 |
| PDF / Word 解析与 PPTX 生成 | PDF/DOCX 附件解析、文档任务 | PDF 文字提取由编入二进制的 `unpdf`/PDF.js 在进程内完成，`bin/pdfjs/`（`cmaps/` 与 `standard_fonts/`）随包并与可执行文件同级；Word `.docx` 解析与可编辑 `.pptx` 生成由内置 TypeScript 代码完成，不需要 Poppler/`pdftotext`、Python 或 LibreOffice。 |
| Python 3 | 可选技能 `ui-ux-pro-max` 本地检索脚本 | 只用 Python 标准库；未安装时仅该技能检索不运行。 |
| MasterGo / Figma MCP | 仅在 `.pi/agent/mcp.json` 配置并授权给专家时 | `config/mcp.example.json` 已改为内网本地可执行文件/内部网关占位；不要依赖 `npx -y @mastergo/magic-mcp` 从外网下载。MasterGo 连接器与 token 由东航内网提供后填入。 |
| Jira / 质效 / MUC 通知 | 按 `config/policies/demand-routing.yaml` 配置才启用 | 默认 `integrations: {}`，只生成本地转派单/邮件文件，无网络请求。接入时填写内网地址与环境变量名（令牌不写入文件）。 |
| 字体与前端资源 | 工作台与交付页面 | 工作台字体已打包进 `apps/web/dist`，CSP 为 `self`；交付页面优先复用本地字体与资产。模型若引用外链资源，内网浏览器无法加载，属于交付检查问题。 |
| `.agents/skills` / `skills-lock.json` | 开发机辅助技能 | 仅开发用，不是产品资产，离线部署不需要；不要在产品专家配置中引用 `.agents/skills/`。 |

## 5. 反向代理与统一身份认证（慧燕 / SSO）

### 5.1 反向代理要求

示例见 `deploy/intranet/nginx.conf.example`。关键点：

- 只反代到根路径（不要把应用挂在 `/rendering/` 子路径；前端 API 固定 `/api/...`）。
- 保留 `Host`、`X-Forwarded-Proto`、`X-Forwarded-Host`、`Authorization`；服务端已按转发协议/主机计算同源地址与预览 CSP。
- 关闭代理缓冲（`proxy_buffering off`）与缓存，读超时至少覆盖任务时长（示例 7200s），否则 SSE 进度会卡顿或断开。
- 请求体上限大于 25 MiB（附件为 base64 JSON，单文件上限 16 MiB，一次最多 6 个）。
- 对外部署必须设置 `RENDERING_ADMIN_TOKEN`（长随机值）；同机反向代理会让所有请求看起来来自回环地址，未设置时本地引导/回环管理员信任有泄露风险。`start` 在非回环监听且缺少管理员令牌/SSO 时也会打印告警。

### 5.2 统一身份认证钩子

服务端支持由内网 SSO/慧燕网关完成认证后注入身份头的模式，不内置特定厂商的 OIDC/SAML 客户端；实际登录跳转、会话与令牌交换由东航统一身份网关负责。网关认证成功后，把稳定用户标识（工号/UPN）放入配置的头：

```env
# 启用 SSO 身份头（默认只有来自可信代理的连接会被接受）
RENDERING_SSO_HEADER=x-auth-request-user
# 推荐同时配置共享密钥，防止绕过代理直接伪造请求头
RENDERING_SSO_SECRET_HEADER=x-rendering-sso-secret
RENDERING_SSO_SECRET=<与网关注入值相同的长随机密钥>
# 可选：只允许指定代理地址提供身份头（不配密钥时默认仅回环 127.0.0.1 / ::1）
RENDERING_TRUSTED_PROXIES=127.0.0.1,::1
# 可选：网关注入管理员标记头
RENDERING_SSO_ADMIN_HEADER=x-auth-request-groups
RENDERING_SSO_ADMIN_VALUE=ux-admins
```

行为约定：

- 首次出现的身份会自动在本地 `users` 表建立映射（`sso_<hash>` 内部 ID，随机不可用 token 只存哈希），同一身份总是落到同一用户，运行记录/项目/附件按用户隔离。
- 启用 SSO 后，`/session` 不再向回环请求发放本地 token，也不再信任“回环即管理员”；管理员只来自 `RENDERING_ADMIN_TOKEN` 或 SSO 管理员标记。
- 身份头必须匹配可信代理列表或正确共享密钥，并且格式限定为工号/UPN/中文姓名等安全字符；伪造、格式错误、停用用户都会被拒绝。
- 前端 Gate 已兼容 `/session` 返回 `{ user }` 的 SSO 场景：浏览器无需保存 token，后续同源请求由网关继续注入身份头。
- 这只是身份接入钩子，不是完整单点登录实现；慧燕的登录跳转、登出、会话超时与管理员组映射需按东航网关规范配置并联合测试。

## 6. 内网运行配置模板

`deploy/intranet/rendering.env.example` 提供完整变量模板，核心项：

| 变量 | 作用 |
| --- | --- |
| `RENDERING_OFFLINE=1` | 开启离线模式：禁用技能市场/GitHub 查询，只开放静态 HTML 交付，设置 pi 离线默认值 |
| `RENDERING_ADMIN_TOKEN` | 管理员令牌；对外/反代部署必填 |
| `RENDERING_SSO_HEADER` / `RENDERING_SSO_SECRET` 等 | SSO 身份头钩子 |
| `PUPPETEER_EXECUTABLE_PATH` / `PUPPETEER_CACHE_DIR` | 预装浏览器路径或缓存目录（离线包自动设置后者） |
| `RENDERING_DB` / `RENDERING_OUT` | SQLite 数据库、工作区与输出目录；建议指向可写数据盘 |
| `RENDERING_RUNS` / `RENDERING_BROWSERS` | 单实例并发任务与浏览器上限；多实例用不同端口与 `RENDERING_WORKER_ID` |
| `RENDERING_LOG` | `debug|info|warn|error`，单行写 stderr |
| `RENDERING_ALLOW_BUILD_TARGETS=1` | 仅在已额外准备前端构建环境（如 Node/pnpm）与内部 npm 镜像时，允许 React/Vue 原型目标；默认关闭 |

模型连接与密钥不写入环境模板：模型连接在设置/`rendering.config.ts` 配置，密钥只进入专用凭据文件并由 `utils/redact.ts` 统一脱敏。系统级服务示例见 `deploy/intranet/rendering.service.example`；若用容器，请把离线包解压进经批准的内网基础镜像，并在容器内执行同一 `start.sh`。当前仓库不包含直接拉取公网基础镜像的 `Dockerfile`，因为内网构建机无法访问 Docker Hub。

## 7. 隔离与任务执行边界

- 当前服务以单进程、Linux 下 `--workers N` 集群或手动多实例运行，每个任务在按用户和项目隔离的独立工作目录（`.rendering/projects/users/<user>/<project>/.runs/<runId>`）中写入，浏览器检查使用独立 browser context 并在受限 iframe 中预览交付页面。
- 专家工具（`read/write/edit/bash`）以服务进程用户身份运行；**操作系统级/容器级隔离需要由部署环境提供**（专用低权限用户、只读根文件系统、无外网路由、CPU/内存配额、按项目挂载数据卷）。不要在承载敏感数据的主机上以高权限账号直接运行。
- 任务恢复、幂等外部提交、人工审批与 PostgreSQL/pgvector 多模态知识库（向量/OCR/RRF、Skill 引用登记与规范同步更新）属于产品后续能力；当前内置的是本地 SQLite FTS5 知识库（文档导入、版本发布/回滚、项目可见性、运行级版本快照与 `knowledge_search` 检索工具）。离线部署包不伪装已具备上述企业集成。

## 8. 启动前自检清单

1. `sha256sum -c` 校验离线包；`deploy/intranet/smoke.sh` 通过（单文件二进制、`bin/photon_rs_bg.wasm`、`bin/pdfjs/`、静态前端、配置、浏览器缓存）。
2. `RENDERING_ADMIN_TOKEN` 已设置（或已配置可信 SSO 共享密钥）；nginx 示例已关闭缓冲并设置长超时。
3. 在“设置 → 模型与连接”配置内网模型并保存密钥，先用一个只读/文档任务验证连通性。
4. 上传一个 `.docx` 并以“文档制作”任务类型验证 Word → 可编辑 PPT；上传中文文字版 PDF 确认进程内解析正常（不需要 `pdftotext`）。
5. 页面任务使用静态 HTML 目标验证预览、浏览器校验、ZIP 下载；不需要内网 npm 或 React 工具链。
6. 离线断网环境下打开浏览器开发者工具 Network，确认除内网主机与模型地址外没有外部请求。
7. 重启二进制确认历史记录、暂停任务与已交付快照仍可读；备份 `.rendering` 与 `.pi/agent`（凭据单独保护）。
