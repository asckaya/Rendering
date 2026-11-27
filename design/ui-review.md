# Client state and acceptance

Baseline: [client spec v3.2](ui-spec.md). This file records what the client does now and what was actually verified — never what was intended. Older passes are in git history.

## Current state · 2026-11-24

The studio runs on Tailwind CSS v4 tokens plus HeroUI v3 primitives, with i18next catalogues split per namespace. Screens: studio home, conversation with collaboration activity, preview and device modes, delivery report and design tokens, expert team, workflows, skill library, settings, project picker, command palette.

### Window chrome

The desktop shell has no title bar, so the first row of the window belongs to the renderer and each platform hands that row to a different owner.

| Environment | Top left | Top right |
| --- | --- | --- |
| macOS | Traffic lights over the sidebar; the brand row is the same 48 pt row as the workspace header and reserves 84 pt for them | — |
| Windows / Linux | — | Caption buttons drawn as a title-bar overlay, 48 pt tall and themed with the system; the header reserves 148 pt |
| Browser | — | — |

`apps/desktop/src/lib/shell.ts` decides which case applies (`isMacShell`, `hasCaptionOverlay`, `windowControlInset`) from the user agent, the only signal that survives context isolation. The workspace header and the sidebar brand row carry `drag-region`, so the window moves by its toolbar; controls inside opt out with `no-drag`.

### Workflow guarantees the UI depends on

- `packages/backend/src/workflows/page/index.ts` composes the page workflow (options, gates, ordering, spec validation); `steps.ts` holds the stage bodies.
- A stage that does not run publishes `step:skip` with its title and reason; the client shows the reason inline and excludes it from the completed count.
- A run owns its workspace: `resetWorkspace` clears scratch files before the first step and keeps `ledger/`, `artifacts/`, `delivery.json` and `project.json`.
- Expert verdicts survive the repair loop (`mergeFindings` replaces only the checks that just ran), and a reviewer's 「必须改」 lines become blocking findings.
- Delivery requires markup and at least 200 visible characters; otherwise the run fails instead of shipping a skeleton.
- A turn that ends on its output budget raises `OutputBudgetError`; every turn records `stopReason` and token counts in the event log, and each tool call records its target.
- Server prose (`step:skip` reasons, `run:fail` text) is Chinese; the client localises step labels itself and falls back to the server title.

## Verification

| Check | Result |
| --- | --- |
| `pnpm typecheck` · `pnpm lint` · `pnpm knip` | clean for root, backend and desktop |
| `pnpm test` | backend 42 files / 259 tests, desktop 7 files / 16 tests |
| `pnpm desktop:build` | renderer, assets and embedded backend (6.8 MB) |
| `pnpm --filter @rendering/backend build` | 12 files, 412 kB |
| i18n catalogues | `zh-CN` and `en-US` hold the same 239 keys |
| macOS window | Real window moved by its header from (36, 33) to (112, 88); traffic lights level with the brand row; collapsed sidebar moves header content to 84 pt |
| Windows / browser layout | Computed padding measured in Chromium with the matching user agents — brand row 84/16 and header 20/16 on macOS, brand row 16/16 and header 20/148 with a caption overlay, brand row 16/16 and header 20/16 in the browser |

Not verified: a real Windows or Linux window (caption-button placement and high-DPI scaling), element comments driven by a real mouse, expert create/edit/save, skill installation, IME send, 200% zoom.

## Acceptance run of the page workflow · 2026-11-24

Prompt `做中国东方航空（东航）官网首页…` in project `默认项目` on `luban/Qwen3.8-27B` (thinking low, maxTokens 131072, contextWindow 262144), through the web harness (`packages/backend/dist/modes/http/main.mjs` on 8787, `pnpm ui` on 5173, headless Chromium on 9333) with `RENDERING_EVENT_LOG` capturing every event.

- `run:done` after 4517.7 s (75 min 18 s): 5346 events, 21 steps, 115 tool calls, 265 screenshots, 0 failed requests.
- Steps: 识别任务 36.9 s · 结构 1474.2 s (11 tools, one clarification answered, `design/ux.md` 19,961 bytes) · 视觉 1477.1 s (11 tools, `design/ui.md` 37,020 bytes) · 生成页面代码 542.8 s (24 tools, `dist/index.html` 113,811 bytes) · 浏览器校验 4.1 s · 按检查返工 982.6 s (69 tools, three edits) · 交付.
- Skipped with reasons: 澄清需求 (no answerer), 构建 (static page), 专家复核 / 评审团 (route did not ask for them). 按意见返工局部 and 准备工程 reported `done` in this run because its build predates their gate; `tests/workflow.test.ts` pins both as `step:skip`.
- Delivery: `可交付（通过 20 · 待确认 1 · 未通过 0）`; `page.html` 114,452 bytes, title `中国东方航空 · 东方万里行 全球航线`, 726 visible characters, no overflow across seven device profiles, axe-core (wcag2a/aa) clean, dark mode verified, no console errors. One warning: touch targets below 44 px on tablet for `a`, `button.lang-btn`, `button.toolbar-login`, `button.toolbar-register`.
- The repair round fixed four real defects — a `triggerEl` `ReferenceError` behind the language toggle, four hardcoded colours, a 6 px radius outside the tokens, and two dark-mode contrast failures (2.69:1) — before delivery.
- Observed in the UI: `专家团队正在协作`, `澄清需求 · 已跳过 · 路由判定不需要澄清`, `已完成 17 项活动 · 75 分 18 秒`, `20 项检查通过 · 1 项待确认`, `查看生成页面 page.html · 111.8 KB`, and the preview panel rendering the 东航 page. English locale: `The expert team is working`, `Experts are collaborating`, `In progress`, `Generate the page`.
- The repair round is where this model spends most of its time and it reads far more than it writes; the repair prompt therefore orders the write before the verification.

Evidence outside the repository: `/tmp/render-e2e/timeline14.md` (steps × screenshots × HTTP), `events14/<runId>.ndjson` (every event with timestamps), `shots/` (265 frames), `current.png` / `current-light.png` (the delivered page), `accept-preview2.jpg` (in-app preview).

## Open work

- [ ] Real Windows and Linux windows: caption-button placement, high-DPI scaling, drag from the toolbar.
- [ ] Drive element comments with a real mouse in the demo: enter mode, click a region, check bubble bounds, Esc layering, add/remove draft, switch file without leaking the target.
- [ ] Exercise expert team create, edit, remove, undo, reference-protected delete and save with a temporary draft.
- [ ] Exercise skill library search, installed filter, detail, install/cancel states through the real service path.
- [ ] Verify keyboard paths: Tab/Shift+Tab, arrow keys in tabs, Esc layering, focus restore after dialogs, IME composition while sending.
- [ ] Localise server prose: `run:fail` and `step:skip` carry text, not codes; the fix needs a copy contract plus a persisted `error_code`.

## Styling stack

- **Tailwind CSS v4** through `@tailwindcss/vite`; tokens are declared once in `apps/desktop/src/styles.css` (`@theme` plus light/dark variables). Components never hard-code colour, radius or duration.
- **HeroUI v3** (`@heroui/react` + `@heroui/styles`, React Aria based) supplies interactive primitives — buttons, fields, switches, checkboxes, radio groups, tooltips, popovers — while the visual layer stays bespoke.
- **No second component library**; the Headless UI / shadcn/ui comparison is closed.
- **i18next** with catalogs split per namespace (`src/i18n/locales/<language>/<namespace>.json`), so parallel work never edits one catalog.

Navigation, the studio layout, the composer dock and the artifact viewport are composed with flex/grid and container queries. Native `dialog` (via the shared `Modal`) and `<details>` semantics are preserved; selects use the shared HeroUI compound control, and popovers portal into their nearest dialog so the top layer does not obscure them.

Standing rules: static screenshots cannot prove animation timing or model-level local edits; never report a check that was not run; never run a real model without an explicit request.
