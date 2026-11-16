# Client work packages and acceptance

2026-11-16 · Baseline: [client spec v3.2](ui-spec.md). Update the document before dispatching implementation, and keep this table honest: it records what was actually verified, not what was intended.

## 2026-11-16 · Studio redesign and native-window review

This pass supersedes the older browser-only visual verification below. Screenshots and raw inspection data remain local under the ignored `design/qa/` directory; real service data and explicitly labelled demo deliveries were reviewed separately.

- Unified typography, semantic radii, control heights and text alignment. The shared HeroUI v3 Select handles real controlled values, keyboard selection, disabled options and dialog-contained popovers. Custom Tailwind font sizes are registered with `tailwind-merge` so they no longer remove text colour utilities.
- Rebuilt the studio home, full-page experts/workflows/skill library, settings and task options. Preserved the typewriter title and added Rendering copy and bespoke brief illustrations.
- Added Markdown expert output, expandable collaboration activity, tool calls and explicit waiting/failure/interrupted states. Activities derive from actual events and preserve interleaved experts and retries. Demo event playback uses this same renderer and does not call a model.
- Rebuilt design-token inspection and check reports using the selected delivery's content. Reports never borrow a summary from a different run.
- Fixed the root grid's implicit minimum height: long real history no longer pushes the sidebar brand and footer outside the native window. The floating composer is an opaque single surface, includes its action row, and stays centred at a maximum width of 700px when the preview is closed.

| Check | Observed result |
| --- | --- |
| `pnpm check` | Passed: root/backend/desktop typecheck and lint, 174 backend + 10 desktop tests, Knip. Four new tests cover typography merging and activity-event ownership/retries. |
| `pnpm desktop:build` | Passed: desktop renderer, assets and embedded backend. Existing non-module prepaint-script and bundle-size notices remain. |
| Real built Electron client | Started with `pnpm desktop:start --remote-debugging-port=9333`; screenshots captured from that renderer, with native mouse/keyboard inspection through CUA. |
| Native window dimensions | Physically resized to 1440×833, 900×700 and 640×520 CSS pixels. Verified both palettes across the screenshot set; returned to 1440×833 and the original dark preference. |
| Home and sidebar | Real saved history used. Root height and scroll height both 833px at the large size; brand, native titlebar safe area and footer remain in bounds. Compact home scrolls naturally. |
| Full-width conversation | Composer measured 700px with preview closed; opaque background covers the context and action rows. Narrow-window composer measured 566px. |
| Select geometry | 44px trigger; value and indicator centres match the trigger centre. Removed the default absolute indicator positioning and duplicate field wrappers. |
| Native Select interactions | Arrow-key selection updates a demo expert draft and enables its save action. Popovers appear above native dialogs; Escape closes the popover while keeping its dialog open. No real expert configuration was saved. |
| Theme preferences | Changed via the actual settings control for light/dark inspection, then restored dark via the same keyboard-driven control. |
| Typewriter | Eight samples across deletion/typing cycles: heading height 48.59375px and input top 235.828125px remain constant at 1440×833. Text changes normally. |
| Reduced motion | Emulated `prefers-reduced-motion: reduce` in the actual Electron renderer: first phrase remains static and caret is absent across three samples. Override cleared afterwards. |
| Main surfaces | Home, conversation, intermediate output, clarification, preview, design tokens, report, experts, teams, workflows, skill search/installed, settings/models, task options/skills, command palette, project picker and narrow navigation captured. |

Not verified in this pass: real-model execution, real expert CRUD saves/conflicts, skill installation/removal, the complete element-comment lifecycle, IME send behaviour, 200% zoom, and the full English catalogue. These require separate interaction or service-path checks; screenshots are not evidence that those operations succeeded.

## Work packages

| Package | Deliverable | File ownership | Status |
| --- | --- | --- | --- |
| A · Element comments | Isolated preview selection via `data-ui-id`, comment bubble, removable task context, source carried into the next run, history preserved; real device viewport sizes | `ArtifactPane.tsx`, comment components, preview bridge, task/prompt contracts and tests | Implemented, part-verified |
| B · Expert team | One entry for view/create/edit/remove/save, duplicate settings entry removed, draft and conflict semantics preserved | `ExpertTeamContents.tsx`, `ExpertSettings.tsx`, `Overlay.tsx`, expert styles | Implemented, not manually verified |
| C · Skill library | Fixed search and view switch, compact rows, detail and install choice, installed filter, honest status and provenance | `SkillLibraryPanel.tsx`, `library.css`, `useSkillLibrary.ts` | Implemented, not manually verified |
| D · Visual integration | Radius scale, continuous workspace, preview toolbar, composer and settings refinement, motion, wiring and QA | `App.tsx`, `Sidebar.tsx`, `Composer.tsx`, shared CSS | Implemented; see verification log |

Shared files are wired by the integration pass and must not overwrite unrelated uncommitted work. Any saved result has to be confirmed by a real service; the demo never means a real run succeeded.

## 2026-11-16 · Follow-up keyboard focus review

The earlier screenshots mostly captured resting states and missed HeroUI's focused field shadow. This follow-up reproduces the brief-card → composer focus path and checks Tab navigation across 17 page/expanded states (505 recorded stops, including repeated shell navigation). Focus screenshots and raw geometry stay in the ignored local QA directory.

- Removed the extra rectangular focus ring from the composer and both shared skill search fields. Their outer rounded surface owns one 2px focus outline.
- Removed the brief-card's duplicate focus shadow; its native semantic outline follows its radius.
- Rounded native disclosures and implicit keyboard-focusable scroll regions. Scroll regions keep an inset outline; the preview splitter uses a narrow rounded highlight.
- Rechecked all three homepage directions. Native mouse → Tab → Shift+Tab returns to the composer with the single outer rounded indicator. Light/dark screenshots and a forced-colours media override confirm the indicator remains visible. Appearance overrides were cleared; no model was called and no expert/model settings were saved.
- `pnpm desktop:build` and desktop Biome lint passed after the focus changes. No new unit tests were added for these reversible visual states. Generated-page iframe contents and the complete comment interaction remain outside this follow-up's coverage.

## Earlier verification log (before the studio redesign)

| Check | Result |
| --- | --- |
| `pnpm check` (typecheck, lint, 174 backend + 6 desktop tests, knip) | Passes after the styling migration |
| `pnpm desktop:build` (renderer CSS/JS + embedded backend) | Passes; renderer CSS 507 kB (52 kB gzip), JS 720 kB (220 kB gzip) including HeroUI |
| Tailwind + HeroUI migration, browser pass | Verified in Chromium against the Vite renderer: home, conversation with preview, settings (general + models), expert team, skill library, task options; light and dark; 1440×900, 900×700, 640×520 and English locale |
| Legacy stylesheets removed | `styles-panels.css`, `settings.css`, `library.css`, `experts.css`, `feedback.css`, `responsive.css`, `motion.css` deleted; only `src/styles.css` remains. Components use tokens from `@theme` and no legacy class names |
| i18n coverage | Every user-facing literal in `src` comes from i18next; catalogs split per namespace, `zh-CN` and `en-US` have identical key sets; hook-level errors localised through `errors.*` |
| Home typewriter | Verified in the browser: phrases delete and type, the composer does not move (measured at 640px in English), reduced motion shows the static first phrase |
| `pnpm typecheck` | Passes (root, backend, desktop) |
| `pnpm desktop:build` | Passes, renderer and embedded backend |
| `cd apps/desktop && npx biome check --config-path biome.json src electron scripts vite.config.ts` | 0 diagnostics |
| `pnpm test` | Backend 174 tests, desktop 6 tests — all pass |
| Preview device modes | Desktop 1440×900, tablet 768×1024, phone 375×812 and fit-width selected in Chromium; frames scale and centre with size and ratio labels |
| Floating composer and scrollbars | Verified in Chromium (light and dark): content scrolls behind the input card, the last card clears the dock, workbench scrollbars stay hidden, dialog scroll areas keep a thin scrollbar |
| Element comments end to end | Message validation, task-option limits and snapshot references covered by `packages/backend/tests/element-feedback.test.ts`; interactive click/bubble flow **not yet driven with a real mouse** |
| Expert team CRUD | Rendered in demo mode; create/edit/remove/save and reference protection **not yet exercised** |
| Skill library | Rendered in demo mode; search, detail, install states **not yet exercised** |
| Light theme, compact window (640×520, 900×700, 960px split switch) | Checked in Chromium screenshots; the workspace switches from conversation to preview at the 960px container breakpoint. **Real Electron window not re-checked after the migration** |
| Real Electron window (`pnpm desktop --demo`) | **Not run after the migration** — all screenshots came from the Vite renderer in Chromium, so native titlebar/traffic-light hit-testing is unverified |
| Real model E2E | **Not run** — scheduled separately by the user |

## Open work

- [ ] Drive element comments with a real mouse in the demo: enter mode, click a region, check bubble bounds, Esc layering, add/remove draft, switch file without leaking the target.
- [ ] Exercise expert team create, edit, remove, undo, reference-protected delete and save with a temporary draft.
- [ ] Exercise skill library search, installed filter, detail, install/cancel states through the real service path (no unnecessary third-party installs).
- [x] Screenshot light theme and compact widths (640×520, conversation/preview switch, settings under 680px) in the real Electron client; see the dated review above.
- [ ] Verify keyboard paths: Tab/Shift+Tab, arrow keys in tabs, Esc layering, focus restore after dialogs, IME composition while sending.
- [x] Check reduced-motion behaviour in the real Electron renderer via a media-preference override; see the dated review above.
- [ ] Real model E2E: only when the user schedules it; record model, parameters, events, checks and the immutable delivery.
- [ ] Extend interaction coverage for unverified service operations; desktop tests now also cover typography merging and interleaved collaboration events.

## Styling stack (decided)

The client used to be hand-written CSS with semantic tokens plus native `dialog`, `select` and `details`. It now runs on:

- **Tailwind CSS v4** through `@tailwindcss/vite`, with tokens declared once in `apps/desktop/src/styles.css` (`@theme` plus light/dark CSS variables). Components never hard-code colour, radius or duration.
- **HeroUI v3** (`@heroui/react` + `@heroui/styles`, React Aria based) for interactive primitives: buttons, fields, switches, checkboxes, radio groups, tooltips, popovers. The visual layer stays bespoke; HeroUI only supplies behaviour, focus management and accessible state.
- **No second component library.** The earlier Headless UI / shadcn/ui comparison is closed: HeroUI won on coverage and finish once its tokens were mapped onto ours.
- **i18next** with catalogs split per namespace (`src/i18n/locales/<language>/<namespace>.json`). `app.json` holds shell keys; each screen owns its namespace, so parallel work never edits one catalog.

Navigation, the studio layout, the floating composer dock and the artifact viewport are hand-composed with flex/grid and container queries. Native `dialog` (via the shared `Modal`) and `<details>` semantics are preserved. Selects now use the shared HeroUI v3 compound control with React Aria selection semantics; popovers portal into their nearest native dialog so the top layer does not obscure them.

Guardrails that stay in force:

- Map tokens once; a component that needs a new colour or radius adds a semantic token instead of a literal.
- One component uses one styling system. Legacy stylesheet files are deleted as each screen migrates; nothing imports two.
- Keep `pnpm desktop:build` green and re-check focus rings, reduced motion and both palettes after every screen.

Standing rules: static screenshots cannot prove animation timing or model-level local edits; never report a check that was not run; never run a real model without an explicit request.
