# Rendering client spec

Version 3.2 · 2026-11-16 · Acceptance baseline for the desktop client. Implementation status and open work live in [ui-review.md](ui-review.md). Product UI copy is Chinese; this document is written in English.

This spec covers the Rendering application only: window, navigation, home, conversation, artifact preview, expert team, skill library, settings and per-task options. It does not describe the websites the agents generate, and it does not modify `config/design-systems/`, `config/design-templates/` or the bundled skills.

## 1. Direction: a studio for the work

Home helps start a design; the run view explains collaboration and receives answers; the delivery area lets people inspect the result, check evidence and leave targeted comments. The layout moves from “chat plus a file panel” to “artifact and collaboration in one studio”.

Light theme uses a near-white canvas, a slightly cooler grey navigation column and near-black text. Dark theme uses a near-black canvas with three clearly separated charcoal layers. Primary actions use black-and-white contrast; brand periwinkle blue (#5668E8 in the mark, `--accent` for interaction) is reserved for the mark, selection, focus and links. **No liquid glass, refraction, backdrop blur or coloured ambient gradients.**

The client is styled with **Tailwind CSS v4 utilities over CSS-first tokens** plus **HeroUI v3** primitives (React Aria based) for interactive controls: buttons, fields, menus, popovers, tooltips, switches and checkboxes. HeroUI supplies behaviour and accessible state; every surface, spacing and typographic decision stays bespoke so the workbench does not read as a component-library demo. One styling system only: a screen never mixes legacy stylesheet classes with the new tokens, and components never hard-code a colour, radius or duration.

The signature experience is inspectable, addressable delivery: the user knows which round they are looking at, which checks need confirmation, and can point at a region of the artifact to request a local change. Without service evidence there is no score, fixed stage count or success state.

## 2. Window and space

| Area | Decision |
| --- | --- |
| Navigation | 240px in wide windows; brand, primary action, history and settings have distinct roles; history scrolls on its own |
| Window toolbar | 48px target, respects the native traffic-light safe area; project, task, search and view toggles in one row |
| Main content | Continuous with the toolbar: no thick top band, no extra top whitespace, no rounded outer shell |
| Conversation | Reading width capped at 760px; keeps its measure in split view; divider is draggable |
| Artifact column | About 50% by default, bounded by actual space; file tabs (48px) and view toolbar (36px) stay inside the column |
| Home | Core width 840px including padding on one axis; short windows scroll naturally |
| Dialogs | Settings capped at 860×650px; title, categories and footer stay visible, body scrolls |

Traffic lights occupy roughly 88×48px in the top-left; no web controls go there. While an overlay is open the drag region behind it must not capture the pointer. Window defaults and restore behaviour stay in the main process.

Below 1200px application width the navigation becomes a drawer. When the workspace container is at most 960px the client switches between conversation and preview instead of squeezing both. Below 680px settings categories turn into a horizontal row. At 640×520px the primary input, save, close and back controls remain reachable.

The composer floats over the conversation: content scrolls behind it and only the input card covers text. There is no flat band cutting the conversation off. Scrollbars are not drawn in the workbench; wheel, trackpad and keyboard scrolling still work.

## 3. Type, colour and radius

UI text uses locally bundled Noto Sans SC Variable for Chinese, English and numbers; code uses locally bundled Roboto Mono Variable. No OS-specific PingFang, Songti or SF font is preferred. Fonts are self-hosted with their open-source licences, not loaded from an external CDN. Generated pages use the same declared family; offline exports must carry font assets to guarantee identical rendering. These are product typography choices, not official VIS wordmark rules.

| Role | Size / line height | Weight |
| --- | --- | --- |
| Home typewriter title | 28–32 / 1.35 | 600 |
| Page title, main conclusion | 24 / 1.35 | 600 |
| Dialog title, section heading | 18 / 1.5 | 600 |
| Body, primary input | 16 / 26px | 400 |
| Navigation, labels, buttons | 14 / 21px | 400–550 |
| Supporting copy | 14 / 21px | 400 |
| Time, source, file size | 12 / 18px | 400 |

Narrow windows change layout; they never scale the whole application down. Important errors and help text never drop to micro sizes.

| Token | Light | Dark |
| --- | --- | --- |
| canvas (`--background`) | `#FFFFFF` | `#151518` |
| sidebar | `#F7F7F8` | `#101013` |
| surface / raised (`--surface`) | `#FFFFFF` | `#1D1D21` |
| surface-secondary | `#F6F6F7` | `#232328` |
| surface-tertiary / hover | `#EFEFF1` | `#2B2B31` |
| default (quiet fill) | `#F1F1F3` | `#26262C` |
| text (`--foreground`) | `#1A1A1D` | `#ECECEF` |
| muted | `#70707A` | `#93939D` |
| border | `#E5E5E9` | `#32323A` |
| hairline / hairline-strong | `#00000006` / `#00000011` | `#FFFFFF07` / `#FFFFFF13` |
| accent | `#4F5FD8` | `#8B98FF` |
| success / warning / danger | `#2F7D5B` / `#9A6512` / `#BB3B33` | `#7CC4A1` / `#E0B075` / `#EF918A` |

Successful, waiting and failed states always pair their semantic colour with text or an icon; colour is never the only carrier. The active theme is one attribute on `<html>` (`data-theme="light|dark"`), so CSS, native form controls and the artifact iframe agree.

Brand blue comes from the existing assets. Success, waiting and failure use the existing semantic colours and always pair with text or an icon.

| Token | Value | Use |
| --- | --- | --- |
| radius-xs | 4px | shortcuts, micro labels, checkboxes |
| radius-sm | 8px | compact controls |
| radius-md | 10px | compact tabs and icon controls |
| radius-lg | 12px | navigation, buttons and compact cards |
| radius-xl | 16px | fields, menus, cards and large icon tiles |
| radius-2xl | 22px | composer and dialogs |
| radius-3xl | 28px | large composed surfaces |

Choose by role, then check padding. Nested edges stay close to concentric. The composer has one opaque shell; its textarea is borderless and its context/actions live inside the same shell. Avatars, send buttons and status dots remain circular. Conversation and preview columns keep square outer edges. Shared class merging explicitly recognises typography and shadow tokens so font sizes cannot erase text colours.

## 4. Home, conversation and artifact

The home title cycles through Rendering slogans with the requested typewriter effect and reserves its line height. A studio eyebrow, brief cards for website/dashboard/mobile directions and an explicitly labelled collaboration demo form one vertical composition. The home title invites, the input carries the main action. Project and team are input context; delivery and skill/rule options are per-task configuration with lower weight than the request. Suggestions only fill the draft and focus the field; they never send. The demo is labelled explicitly.

The application grid owns one `minmax(0,1fr)` row, and navigation/history/content have explicit shrink boundaries. Only history and content scroll; the brand and settings stay fixed. The conversation composer is centred and capped at 700px even when preview is closed.

The composer is a light outline with a small shadow at rest and a stronger edge on focus; do not stack a textarea outline on top. Rotating titles never push the input. Enter inserts a newline, ⌘/Ctrl+Enter sends, IME composition never triggers a send, and demo mode cannot send.

Keyboard focus uses a 2px semantic outline that follows the focused surface's radius. Embedded composer/search inputs suppress their own HeroUI focus ring and delegate the indicator to their outer rounded surface. Native scroll regions use a rounded inset outline; disclosures inherit the shared radius. Keep the indicator visible in forced-colours mode rather than relying on box shadows alone.

![Studio layout proposal](assets/rendering-layout.png)

Expert team, workflow and skill library are full workspace pages reached through the sidebar. Settings and per-task choices use the shared dialog.

Conversation renders requirements, collaboration, questions and delivery from real events. Activity cards show the latest Markdown output without opening a raw log, retain tool calls and separate repeated attempts. Explicit demo event replay is local to the demo card; real runs never use timed progress. Design token documents render actual palettes, type specimens, radii and spacing. Reports show the selected run summary only in its matching run scope, followed by the original Markdown evidence. Process detail is summarised by default and expands into experts and steps; there is no fixed stage count and no per-token animation. New content stops auto-following once the user scrolls up.

The artifact column shows only the current manifest. File tabs are a compact segmented group where the active item differs by brightness and a light shadow. The second row holds device size, source, copy, refresh and comment controls; close is always reachable. The application theme styles the shell only and never inverts the artifact. The footer shows the real file name, size and download action.

Device modes control real viewport width and height: desktop 1440×900 (landscape), tablet 768×1024, phone 375×812. Each is scaled to fit and centred both horizontally and vertically inside the canvas, with size and ratio in the label. Long pages scroll inside the viewport; the desktop frame is never stretched to the column height. Fit-width uses the real canvas size and never pretends to be a device. Scaling does not change the selected breakpoint, and comment coordinates stay correct across viewport, scale, centring offset and inner scroll.

## 5. Element comments and local revision

This applies to the previewed artifact, not to Rendering's own controls.

1. Browsing is the default: links, scrolling and controls behave normally. The user explicitly enters comment mode, and the toolbar then shows how to leave it.
2. In comment mode hovering highlights the element under the pointer, and its enclosing `data-ui-id` block is outlined too. Clicking locks the element the click landed on; Shift-click locks the whole block; Tab walks the blocks and Enter locks the current one. Clicking blocks navigation and submission for that one click. The bubble shows the tag, its visible text and the block id, plus a comment field. Clicking empty space cancels; Esc closes the bubble first, then leaves the mode.
3. A comment binds run, delivery scope, file path and a target: either a block id, or a block id plus the element tag, its structural path and its visible text. Positions stay correct after scaling, scrolling or device changes; switching files never carries an old target over.
4. “Add to comments” only creates a removable task context and returns to the composer. It never calls a model. A new run exists only after the user sends, and the comment plus its source are saved with that run.
5. Experts receive explicit targets and comments and should change as little as possible. This does not promise pixel patches or unchanged DOM. The new delivery is a new snapshot; history A is not overwritten by run B.
6. Missing ids, duplicate ids, unfinished previews, read-only reports and read failures each produce an accurate reason. A target that names an element no longer present in the delivered file is rejected instead of being passed to an expert. Never fake “comment saved” or “change applied”. The demo may show selection and drafts but keeps sending disabled.

Preview keeps using an isolated iframe. The comment bridge transports only validated, bounded fields; messages are checked for source window, channel and shape. It exposes no IPC, filesystem, arbitrary script or host DOM. An injected detection script is the workbench's own fixed code and never trusts instructions returned by the artifact.

## 6. Expert team and skill library

**The expert team page is the single place to manage experts**: the list shows responsibilities, model and skills, and clicking edits in place; create, edit, remove, undo and save all live there. Team composition stays viewable. Global settings no longer duplicates expert CRUD and keeps only general preferences and model connections; skill source management sits in the skill library and expert page.

Use the existing real draft, validation, save and revision mechanics. Closing and reopening preserves unsaved drafts; after a save the actual directory is refreshed; running and historical snapshots are never polluted. Experts referenced by a workflow cannot be silently deleted: show the reference and follow the real service contract. Do not create a second configuration store.

The skill library is built around find → understand → choose to install → assign and manage: fixed search plus discover/installed views; compact rows; clear purpose, source and status; a detail view that both shows content and lets you decide. Installed skills filter by name, purpose and source; empty, error, loading and no-match states are distinct.

Source, install counts and install status all come from real services. No fake leaderboards or unimplemented filters. Keep choosing a specific skill in a repository, install scope, reference protection, error retry and returning to the source page's draft. UI acceptance never installs an unnecessary third-party skill.

## 7. Settings, task options and data scope

Settings is one continuous dialog with categories on the left, body on the right and save at the bottom. Fields are at least 40px tall with 8px radius; labels and errors may wrap. Per-task options keep their own scope. Native select, dialog and Tab/arrow/Esc semantics stay.

| Data | Scope | Commit |
| --- | --- | --- |
| Appearance, detailed process view | Application preference on this device | Immediate, saved automatically |
| Models, connections, reusable experts, skill sources | Global workspace config | Explicit save, applies to new tasks |
| Delivery target, brand, template, theme, font scale, team, execution mode, design reference | Current task draft | Applied with that request |
| Additional skills, collaboration rules | Current task draft | Same; never rewrites expert defaults or global rules |
| Effective config and delivery after start | Current run | Read-only snapshot |

A missing task option means “inherit the default”. Explicit “auto choose” or “none” is distinct from inheritance and must not be overridden by schema defaults. When a delivery target change makes a UI kit incompatible, clear only the incompatible value and explain it next to the field.

Edits inside a dialog panel are provisional; “Done” validates and applies them to the current draft. Closing or Esc discards only the panel's unapplied edits and keeps options already applied to the task. The footer states that the panel applies to this design only. “Restore defaults” clears only the current task overrides.

Requests and applied options are isolated per project and per new task or run id. Switching history never imports another task's draft. When a send is rejected the text and options stay; once the service accepts the run only the sent content is cleared, and text typed meanwhile is kept. Editing during a run prepares the next round and never alters the running config.

Saving is revision-guarded: a conflict keeps the local draft and offers to reload the latest; it never silently overwrites. Credentials are stored by a dedicated service and reads only report configured or missing; keys never come back to the renderer. Configuration existing, a key being stored and a real request succeeding are three different facts, and no “connection tested” label appears without that capability.

## 8. Runs, delivery and history

| Fact | Sole source | Presentation |
| --- | --- | --- |
| Submitting | Request lifecycle, no run id yet | Keep the draft, prevent duplicates |
| Queued | `run:queued` with position | “Queued · position N”; unknown position says queued only |
| Current step | `step:start` joined by step id | Real titles; parallel work reports a count and names |
| Done / failed / skipped | `step:done` / `step:fail` / `step:skip` | Icon, short status, real duration or reason; skipped is not success |
| Text and tools | `agent:delta` / `agent:tool` | Bound to the real step; never invent tool args or timing |
| Waiting for the user | Pending `question:asked` on a controllable run | Inline form plus a sidebar “needs you” marker |
| Finished | `run:done` / `run:fail` / `run:cancelled` and the service record | Settle on the domain state, not on transport close |
| Delivery ready | This run's manifest and file reads | The success card links only files that exist |

Process detail is a summary plus a step track built from known steps. Without a known total there is no percentage. Each execution has its own identity; retries are not deduplicated by title. When events cannot express an attempt, fix the contract instead of guessing in the client.

Clarifying questions render inline from real events, never as a modal that interrupts reading. Single choice, multi choice, text and defaults are supported; required answers gate submit; a single choice click only selects. Submitting keeps values, blocks duplicates and shows failures in place; success shows a read-only answer summary. “Answer later” or Esc collapses the form without answering, and only a real `question:skipped` event reports a skip. Old runs that are no longer controllable show the questions but no submittable form.

Stop targets a real active run id: the button reports “stopping” until the domain confirms “stopped”. Cancellation is not failure. Failures show the real reason and refill the draft on retry instead of silently calling the model again. A lost connection reports a state read from the application service; a transport ending never becomes success. History entries with no live process say so and offer a new request instead of a dead stop button.

Delivery replies lead with the result, then a primary file card and the real attached files. JSON renders as readable keys and values with colour swatches where applicable; Markdown supports headings, lists and tables; the raw text is always available. Checks summarise as failed, unconfirmed, passed, and each finding carries evidence.

- The default read is the immutable snapshot for that run. Cards, HTML, assets, source, documents, single-file download and ZIP of run A all come from A; run B never pollutes A.
- An older task without a snapshot says why. A user-chosen “project latest” view is allowed but stays labelled as possibly belonging to another round, with a way back; it is never an automatic fallback.
- The manifest is the file truth. Files that were not produced get no fake tab; empty, loading, missing snapshot and read failure are distinct. “Download package” appears only when a real archive entry exists.
- File requests are isolated by run, scope, file, version and refresh token; a late response never writes into a newly selected file. After a read failure, copy, source and download cannot act on stale content.

## 9. Motion

`motion.css` keeps press 90 / hover 140 / control 180 / reveal 220 / layer 280 / scene 360 / delivery 460 / result 600ms with the existing standard/out/settle easings. Home enters in sequence, menus and groups expand, dialogs and artifact descriptions change space, controls give short feedback. Normal displacement is 4–12px, scale 0.97–1. Actions can be interrupted and splitter dragging has no lag.

Native details can interpolate open and close. Streaming text never replays an entrance. Reduced motion disables displacement, scale, breathing and typing while keeping static state, focus and operable feedback.

## 10. Acceptance

This spec is a target, not proof of implementation; results are recorded in [ui-review.md](ui-review.md).

- `pnpm desktop:build` passes for renderer and embedded backend.
- `cd apps/desktop && npx biome check --config-path biome.json src electron` reports no diagnostics.
- Real Electron via `pnpm desktop --demo`: home, conversation with preview, settings, expert team, skill library, light and dark, compact sizes.
- Element comments with a real mouse: selection, keyboard cancel, bubble position, adding and removing drafts, no target leaking across files; message-boundary and task contract tests where relevant.
- Expert CRUD with temporary drafts, valid fields, reference protection and the save contract; no destructive writes to real user settings.
- Unverified behaviour is reported as unverified. Static screenshots cannot prove model-level local edits or animation timing.
- **Real model E2E is not run automatically**; the user schedules it.

## 11. Document map

This file is the single visual and interaction baseline. Brand assets live in [design/brand](brand/README.md); workflow configuration in [config/workflows](../config/workflows/README.md); bundled skill provenance in [config/skills/NOTICE.md](../config/skills/NOTICE.md). Backend layering rules live in [packages/backend/AGENTS.md](../packages/backend/AGENTS.md), desktop rules in [apps/desktop/AGENTS.md](../apps/desktop/AGENTS.md), and the repository rules in [AGENTS.md](../AGENTS.md).


## 持续会话与调度状态

同一项目的连续输入承接此前需求、人工补充与已保存源码；“新建设计”显式新开会话，不删除历史。会话顶部可展开此前轮次的需求与回答。任务选项沿用所选会话，用户可以为新一轮覆盖。

调度展示真实节点与执行尝试。paused 是等待人工处理，不是完成或失败；刷新、关闭窗口或重启服务后，可继续回答保存的确认卡片。修改方案可以多选影响范围，只有受影响节点及后继重新执行。

最终验收前提供明确标注的草稿预览与检查报告；此时可以继续修复或确认交付，项目正式版本仅在确认后的唯一交付路径中更新。确认不能改变检查证据与严重程度。
