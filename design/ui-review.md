# Client work packages and acceptance

2026-11-15 · Baseline: [client spec v3](ui-spec.md). Update the document before dispatching implementation, and keep this table honest: it records what was actually verified, not what was intended.

## Work packages

| Package | Deliverable | File ownership | Status |
| --- | --- | --- | --- |
| A · Element comments | Isolated preview selection via `data-ui-id`, comment bubble, removable task context, source carried into the next run, history preserved; real device viewport sizes | `ArtifactPane.tsx`, comment components, preview bridge, task/prompt contracts and tests | Implemented, part-verified |
| B · Expert team | One entry for view/create/edit/remove/save, duplicate settings entry removed, draft and conflict semantics preserved | `ExpertTeamContents.tsx`, `ExpertSettings.tsx`, `Overlay.tsx`, expert styles | Implemented, not manually verified |
| C · Skill library | Fixed search and view switch, compact rows, detail and install choice, installed filter, honest status and provenance | `SkillLibraryPanel.tsx`, `library.css`, `useSkillLibrary.ts` | Implemented, not manually verified |
| D · Visual integration | Radius scale, continuous workspace, preview toolbar, composer and settings refinement, motion, wiring and QA | `App.tsx`, `Sidebar.tsx`, `Composer.tsx`, shared CSS | Implemented; see verification log |

Shared files are wired by the integration pass and must not overwrite unrelated uncommitted work. Any saved result has to be confirmed by a real service; the demo never means a real run succeeded.

## Verification log

| Check | Result |
| --- | --- |
| `pnpm typecheck` | Passes (root, backend, desktop) |
| `pnpm desktop:build` | Passes, renderer and embedded backend |
| `cd apps/desktop && npx biome check --config-path biome.json src electron` | 0 diagnostics |
| `pnpm test` | Backend 174 tests, desktop 6 tests — all pass |
| Preview device modes, real Electron demo | Desktop 1440×900, tablet 768×1024, phone 375×812 all horizontally and vertically centred with size and ratio labels |
| Floating composer and hidden scrollbars | Verified in the dark-theme demo window; content scrolls behind the input card and no hard canvas band cuts it |
| Element comments end to end | Message validation, task-option limits and snapshot references covered by `packages/backend/tests/element-feedback.test.ts`; interactive click/bubble flow **not yet driven with a real mouse** |
| Expert team CRUD | Rendered in demo mode; create/edit/remove/save and reference protection **not yet exercised** |
| Skill library | Rendered in demo mode; search, detail, install states **not yet exercised** |
| Light theme, compact window (640×520, 960px split) | **Not yet checked** |
| Real model E2E | **Not run** — scheduled separately by the user |

## Open work

- [ ] Drive element comments with a real mouse in the demo: enter mode, click a region, check bubble bounds, Esc layering, add/remove draft, switch file without leaking the target.
- [ ] Exercise expert team create, edit, remove, undo, reference-protected delete and save with a temporary draft.
- [ ] Exercise skill library search, installed filter, detail, install/cancel states through the real service path (no unnecessary third-party installs).
- [ ] Screenshot light theme and compact widths (640×520, 960px split switch, settings under 680px).
- [ ] Verify keyboard paths: Tab/Shift+Tab, arrow keys in tabs, Esc layering, focus restore after dialogs, IME composition while sending.
- [ ] Check reduced-motion behaviour in the real client.
- [ ] Real model E2E: only when the user schedules it; record model, parameters, events, checks and the immutable delivery.
- [ ] Remove or extend the desktop test suite once interactive flows are covered; today it covers layout helpers only.

## Planned: styling stack

The client today is hand-written CSS with semantic tokens (`light-dark()` pairs) plus native `dialog`, `select` and `details`. That stays until a deliberate migration; this section records the direction and the open decision so the next pass does not re-litigate it.

Adopt **Tailwind CSS v4** as the styling engine: the `@tailwindcss/vite` plugin, CSS-first `@theme`, zero runtime, and our existing tokens map straight onto theme variables. It replaces hand-written spacing and state rules without introducing a second styling system.

The component layer is still open. Visually the user prefers **HeroUI** and **Headless UI** over shadcn/ui, so those are the candidates to evaluate; nothing is urgent and no migration starts before the decision below.

| Option | Strengths | Costs and risks |
| --- | --- | --- |
| Headless UI | Tailwind-native primitives, no imposed look, so every surface follows our spec exactly; small surface area and no theme layer to fight | behaviour only — all visuals, variants and states are ours to build; component coverage is narrower than a full library |
| HeroUI | polished, contemporary component design out of the box; broad coverage; React 19 support; fastest path to a finished-looking settings, menu and dialog layer | ships its own theme tokens and visual language, so our colour, radius and motion spec must be mapped in deliberately; more aesthetic surface to align on a bespoke studio layout; heavier dependency footprint |
| shadcn/ui | copy-in source over Radix, easiest to bend to our tokens, no runtime | visual default is generic; the user prefers the two above |

Decision gate:

1. Spike one representative screen — settings, because it has fields, tabs, a modal, validation and focus rules — in Headless UI and in HeroUI on top of Tailwind v4.
2. Judge on: fidelity to the [spec](ui-spec.md) tokens, dark/light quality, focus and keyboard behaviour, bundle size delta, and how much of our CSS disappears.
3. Pick one component layer; do not mix two primitive libraries in one flow. `shadcn/ui` remains the fallback if neither aligns cleanly.

Guardrails for whichever wins:

- Map `--canvas`, `--surface`, `--raised`, `--line`, radii, motion timings and type roles into `@theme` once; components never hard-code hex values or milliseconds.
- Keep native `dialog`/`showModal()`, customizable `select` with `::picker-icon`, `inert` and roving tabindex. A library must not replace accessible platform behaviour without an equivalent.
- One component uses one styling system; never nest a new component inside an old CSS override chain.
- Migrate screen by screen: home and composer, conversation, artifact pane, expert team, skill library, settings. Each lands with light and dark screenshots at wide and compact widths.
- Keep `pnpm desktop:build` green and the renderer bundle flat, and re-check focus rings and reduced motion after every screen.

Standing rules: static screenshots cannot prove animation timing or model-level local edits; never report a check that was not run; never run a real model without an explicit request.
