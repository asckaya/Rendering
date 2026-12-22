# Client state and acceptance

Spec: [ui-spec.md](ui-spec.md). This file records what the client does and what has been verified.

## Current state

The studio runs on Tailwind CSS v4 tokens plus HeroUI v3 primitives, with i18next catalogues split per namespace. Screens: studio home, conversation with collaboration activity, preview and device modes, delivery report and design tokens, expert team, workflows, design knowledge, skill library, settings, project picker, command palette.

The design knowledge page (sidebar → 知识库) has a published-entry search view for every signed-in user and an admin-only document manager for imports, version inspection, publishing and rollback. The backend keeps sources, versions, entries and a CJK-bigram FTS5 index in `.rendering/knowledge.db`, stores originals under `.rendering/knowledge/files/`, freezes published version ids into each run's journal and exposes `knowledge_search` to experts. Drafts never appear in search; project entries are visible only to their project's runs and to global searches, and publishing an older version rolls back new tasks while active/resumed runs keep their snapshot.

The composer exposes a task-type shortcut (`auto / 页面原型 / 质量检查 / 需求文档 / 竞品分析 / 文档制作`); document task types route to the `documents` workflow and the artifact panel renders Markdown/JSON deliverables plus a download card for editable `.pptx` files. New DOCX attachments are parsed in-process, and the browser preview/download card was type-checked and built; real-mouse verification of these new controls is still pending (see Open work).

### Window chrome

The client runs in a browser tab and uses the browser's own chrome: no custom title bar, caption buttons or drag region. The first row of the layout is a normal application header.

### Workflow guarantees the UI depends on

- `packages/backend/src/workflows/page/index.ts` composes the page workflow (options, gates, ordering, spec validation); `steps.ts` holds the stage bodies.
- A stage that does not run publishes `step:skip` with its title and reason; the client shows the reason inline and excludes it from the completed count.
- A run owns its workspace: `resetWorkspace` clears scratch files before the first step and keeps `ledger/`, `artifacts/`, `delivery.json` and `project.json`.
- Expert verdicts survive the repair loop (`mergeFindings` replaces only the checks that just ran), and a reviewer's 「必须改」 lines become blocking findings.
- Delivery requires markup and at least 200 visible characters; otherwise the run fails instead of shipping a skeleton.
- A turn that ends on its output budget raises `OutputBudgetError`; every turn records `stopReason` and token counts in the event log, and each tool call records its target.
- Server prose (`step:skip` reasons, `run:fail` text) is Chinese; the client localises step labels itself and falls back to the server title.

## Project and conversation management

The sidebar reads project metadata from the server: display name, pin state, run count and slug. Each project row has an always-visible action button (not hover-only) for pin, rename and delete; each conversation row has the same for its whole thread. Opening a project lists its conversations and a new-design shortcut. Pinned projects and pinned threads sort first.

- Rename and delete use the shared native-dialog `Modal`; the name field is labelled, the destructive action is confirmed separately, and errors stay inside the dialog.
- Deleting a conversation removes every run in that thread (including continuations) plus its run state and workspace directories. Deleting a project stops live or waiting runs first, then removes all of its runs, artifacts, preview keys and `project.json`.
- Renaming a project changes its slug and moves `users/<user>/<slug>`; runs and preview keys are rewritten as part of the same operation. A project with a live run can be pinned or given a new display name with the same slug, but not moved. Creating or renaming to an existing name is rejected.
- The composer and crumb use the project display name, while the stored run record keeps the slug.
- The client works with 1440×960 and 390×844 viewports; below 1200px navigation becomes a drawer, and at ≤960px conversation and preview switch instead of squeezing.

## Verification

| Check | Result |
| --- | --- |
| `bun run typecheck` · `bun run lint` · `bun run knip` | clean for root, backend and web |
| `bun run test` | backend 75 files / 478 tests, web 10 files / 29 tests, all passing on the Linux server |
| `bun run build` | client production build |
| Knowledge page browser flow | Playwright with real Chromium against a temporary workspace/data set (no real model): sidebar navigation, keyboard tab switching, search/kind filter/clear, document manager, draft publish v2, rollback v1, dialog file import v3; 1440×960 light/dark, 640×520 compact, SSO member read-only search; no console/page errors |
| i18n catalogues | `zh-CN` and `en-US` hold the same keys across all namespaces |
| Browser layout | Computed padding measured in Chromium: brand row 16/16 and header 20/16; collapsed sidebar keeps the primary action and settings reachable |
| Project and conversation management | `packages/backend/tests/project-thread-management.test.ts` and `run-control.test.ts` cover the services and routes; `e2e/project-thread-management.spec.ts` covers the mocked client at 1440×960 and 390×844 |

The browser tests mock `/api/**`; the server tests exercise the same services and routes separately, so the combined real-service browser path is not covered.

## Open work

- [ ] Drive element comments with a real mouse: enter mode, click a region, check bubble bounds, Esc layering, add/remove draft, switch file without leaking the target.
- [ ] Exercise expert team create, edit, remove, undo, reference-protected delete and save with a temporary draft.
- [ ] Exercise skill library search, installed filter, detail, install/cancel states through the real service path.
- [ ] Verify keyboard paths: Tab/Shift+Tab, arrow keys in tabs, Esc layering, focus restore after dialogs, IME composition while sending.
- [ ] Localise server prose: `run:fail` and `step:skip` carry text, not codes; the fix needs a copy contract plus a persisted `error_code`.
- [ ] Exercise project/thread rename and delete through the real service path, at 200% zoom and with keyboard-only action-strip traversal.
- [ ] Run a real-model workflow that calls `knowledge_search` end to end when explicitly requested, and record the frozen versions, tool hits and cited delivery.

## Styling stack

- **Tailwind CSS v4** through `@tailwindcss/vite`; tokens are declared once in `apps/web/src/styles.css` (`@theme` plus light/dark variables). Components never hard-code colour, radius or duration.
- **HeroUI v3** (`@heroui/react` + `@heroui/styles`, React Aria based) supplies interactive primitives — buttons, fields, switches, checkboxes, radio groups, tooltips, popovers — while the visual layer stays bespoke.
- **i18next** with catalogs split per namespace (`src/i18n/locales/<language>/<namespace>.json`), so parallel work never edits one catalog.

Navigation, the studio layout, the composer dock and the artifact viewport use flex/grid and container queries. Native `dialog` (via the shared `Modal`) and `<details>` semantics are preserved; selects use the shared HeroUI compound control, and popovers portal into their nearest dialog.

Standing rules: static screenshots cannot prove animation timing or model-level local edits; never report a check that was not run; never run a real model without an explicit request.
