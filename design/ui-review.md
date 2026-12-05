# Client state and acceptance

Baseline: [client spec v3.2](ui-spec.md). This file records what the client does now and what was actually verified — never what was intended. Older passes are in git history.

## Current state · 2026-11-24

The studio runs on Tailwind CSS v4 tokens plus HeroUI v3 primitives, with i18next catalogues split per namespace. Screens: studio home, conversation with collaboration activity, preview and device modes, delivery report and design tokens, expert team, workflows, skill library, settings, project picker, command palette.

### Window chrome

The client runs in a browser tab and uses the browser's own chrome. There is no custom title bar, no caption-button overlay and no drag region; the first row of the layout is a normal application header.

### Workflow guarantees the UI depends on

- `packages/backend/src/workflows/page/index.ts` composes the page workflow (options, gates, ordering, spec validation); `steps.ts` holds the stage bodies.
- A stage that does not run publishes `step:skip` with its title and reason; the client shows the reason inline and excludes it from the completed count.
- A run owns its workspace: `resetWorkspace` clears scratch files before the first step and keeps `ledger/`, `artifacts/`, `delivery.json` and `project.json`.
- Expert verdicts survive the repair loop (`mergeFindings` replaces only the checks that just ran), and a reviewer's 「必须改」 lines become blocking findings.
- Delivery requires markup and at least 200 visible characters; otherwise the run fails instead of shipping a skeleton.
- A turn that ends on its output budget raises `OutputBudgetError`; every turn records `stopReason` and token counts in the event log, and each tool call records its target.
- Server prose (`step:skip` reasons, `run:fail` text) is Chinese; the client localises step labels itself and falls back to the server title.

## Project and conversation management · 2026-12-05

The sidebar reads project metadata from the server: display name, pin state, run count and slug. Each project row has an always-visible action button (not hover-only) for pin, rename and delete; each conversation row has the same for its whole thread. Opening a project lists its conversations and a new-design shortcut. Pinned projects and pinned threads sort first.

- Rename and delete use the shared native-dialog `Modal`; the name field is labelled, the destructive action is confirmed separately, and errors stay inside the dialog.
- Deleting a conversation removes every run in that thread (including continuations) plus its run state and workspace directories. Deleting a project stops live or waiting runs first, then removes all of its runs, artifacts, preview keys and `project.json`.
- Renaming a project changes its slug and moves `users/<user>/<slug>`; runs and preview keys are rewritten as part of the same operation. A project with a live run can be pinned or given a new display name with the same slug, but not moved. Creating or renaming to an existing name is rejected.
- The composer and crumb use the project display name, while the stored run record keeps the slug. Demo mode hides every mutation control.

Verified: `packages/backend/tests/project-thread-management.test.ts` (8 service/HTTP tests), `packages/backend/tests/run-control.test.ts` (live-run pin refusal, stop-then-delete), and `e2e/project-thread-management.spec.ts` in Chromium at 1440×960 and 390×844. Local screenshots (gitignored): `design/qa/project-thread-management-sidebar.png`, `-rename.png`, `-mobile-menu.png`, `-mobile.png`.

Not verified: these browser tests mock `/api/**`; the server tests exercise the same services and routes separately, but the combined real-service browser path is not covered. Rename/delete at 200% zoom and keyboard-only traversal of the action strips are also unverified.

## Verification

| Check | Result |
| --- | --- |
| `pnpm typecheck` · `pnpm lint` · `pnpm knip` | clean for root, backend and web |
| `pnpm test` | backend 71 files / 437 tests, web 8 files / 26 tests |
| `pnpm web:build` | client type check and production build |
| `pnpm --filter @rendering/backend build` | 12 files, 412 kB |
| i18n catalogues | `zh-CN` and `en-US` hold the same 737 keys across all namespaces |
| Browser layout | Computed padding measured in Chromium: brand row 16/16 and header 20/16; collapsed sidebar keeps the primary action and settings reachable |

Not verified: element comments driven by a real mouse, expert create/edit/save, skill installation, IME send, 200% zoom.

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
- [ ] Exercise project/thread rename and delete through the real service path, at 200% zoom and with keyboard-only action-strip traversal.

## Styling stack

- **Tailwind CSS v4** through `@tailwindcss/vite`; tokens are declared once in `apps/web/src/styles.css` (`@theme` plus light/dark variables). Components never hard-code colour, radius or duration.
- **HeroUI v3** (`@heroui/react` + `@heroui/styles`, React Aria based) supplies interactive primitives — buttons, fields, switches, checkboxes, radio groups, tooltips, popovers — while the visual layer stays bespoke.
- **No second component library**; the Headless UI / shadcn/ui comparison is closed.
- **i18next** with catalogs split per namespace (`src/i18n/locales/<language>/<namespace>.json`), so parallel work never edits one catalog.

Navigation, the studio layout, the composer dock and the artifact viewport are composed with flex/grid and container queries. Native `dialog` (via the shared `Modal`) and `<details>` semantics are preserved; selects use the shared HeroUI compound control, and popovers portal into their nearest dialog so the top layer does not obscure them.

Standing rules: static screenshots cannot prove animation timing or model-level local edits; never report a check that was not run; never run a real model without an explicit request.
