# Web client development conventions

This file lives in `apps/web/` and adds client rules to the root [AGENTS.md](../../AGENTS.md). Visual and interaction values come from the [client spec](../../design/ui-spec.md); read the relevant section while implementing instead of copying a second spec that drifts.

## Responsibility boundaries

- React handles presentation, focus, interaction drafts and view selection. Services own catalogs, configuration validity, run control, queues, events and delivery facts. Do not write expert orchestration, compatibility decisions or fake progress in the UI.
- The client accesses the server through one typed API entry. Components know nothing about credential storage, the filesystem or backend internals.
- The server owns application services. The client never opens a second business implementation or infers run state from transport behaviour.
- `App` composes layout and views. It must not become the state container for every form, install job and request; use components and hooks by responsibility and never store derived domain values twice.
- Import server shapes only through `@rendering/backend/contracts` and the other explicit browser-safe entries. Never map a bare `@rendering/backend` path to `src/index.ts` in `tsconfig.json` or `vite.config.ts`: that entry composes every service and drags the server implementation into the client type check and build.

## Modern UI baseline

- Target current Chromium browsers, React 19 and strict TypeScript. Prefer native `dialog`, customizable `select`, `inert`, native form validation, container queries, flex/grid, `clamp()` and CSS semantic variables.
- No legacy-browser polyfills, compatibility shells or double render trees. Check current official APIs, installed types and actual need before adding a dependency; do not replace a native control with a heavy component library.
- Design component state and effects around real lifecycles. Requests must not let late responses overwrite a newer selection; cancellation, failure and cleanup are explicit, and no empty catch silences errors.
- Styling is one system: Tailwind CSS v4 utilities over the CSS-first tokens in `src/styles.css`, with HeroUI v3 (React Aria) supplying interactive primitives. `src/components/ui/` holds the only shared wrappers (`Button`, `IconButton`, `Kbd`, `Segmented`, `Textarea`, `Select`, `LanguageSwitcher`). No second stylesheet layer, no hand-written `.component-x` blocks, and no hard-coded colours, radii or durations in components.
- Extract shared tokens and semantic components; do not invent a generic configuration engine for two slightly similar call sites. Edit the original token and delete obsolete overrides instead of appending ever-stronger selectors.

## Visuals, layout and motion

- System UI fonts, Chinese reading sizes, light/dark semantic tokens and status colours follow the spec. Important explanations never drop to micro grey text; measure contrast against the real surface.
- Home builds a vertical composition around the input. Short windows scroll naturally; never patch them with transforms. The sidebar's primary action and settings stay fixed and only project history scrolls.
- Responsive decisions follow the space the content needs: navigation becomes a drawer below 1200px, the workspace switches between conversation and preview at 960px, compact settings at about 680px. Local layout reads container size, not display size.
- Manage continuous space with min/max, flex/grid and clamp; exact numbers are for window safe areas, controls and tokens. A narrower window changes layout instead of shrinking the page or body text.
- The default window starts wide and restores within the workspace bounds; manual resizing may still reach 640×520. One narrow-window test does not change the wide-start requirement.
- Motion is a product requirement: entrances and exits, navigation selection, expansion, control feedback, clarification, running and delivery. Use consistent timings and easings, keep actions interruptible and never queue animations of obsolete state.
- Animation never fakes run progress, delays an action or creates layout jumps. High-frequency token streaming does not trigger per-character layout animation. Reduced motion removes loops, displacement, scale, spring and flashing while keeping static status feedback.
- Every surface is opaque: no vibrancy, backdrop blur or translucency, so the first paint and every overlay match the canvas. Contrast still adapts to light, dark and increased-contrast settings.

## Native window, controls and accessibility

- Reserve space for the traffic lights and mark every interactive element no-drag. While a drawer or dialog is open, the title bar behind it stops contributing a drag region; z-index does not replace this.
- Single-choice fields use the shared HeroUI v3 `Select` with a value-based options contract, labels, keyboard selection, required/disabled semantics and one indicator. Popovers inside a native dialog portal into that dialog to preserve top-layer hit-testing. Multi-select skills use search plus checkboxes; never hand-write a name and pretend it exists.
- Modals use `showModal()` with a single title; the background is inert and focus enters, stays and is restored. Esc acts on the topmost picker or layer and never cascades through several dialogs.
- Settings categories and file tabs use roving tabindex with correct ARIA wiring and arrow keys. Actions that appear on hover must also be visible on keyboard focus.
- Never send or submit a model name during IME composition; plain Enter inserts a newline or commits locally, and only an explicit shortcut submits the task.
- Every icon button has an accessible name; status graphics pair with copy and errors are associated with fields. Streaming updates do not steal focus or announce token by token.
- At 200% text zoom, important content, form labels and save actions remain reachable. UI font size and artifact viewport/scale are separate controls.

## Drafts, runs and delivery

- Global settings hold appearance, model connections and reusable experts. Experts are managed on the expert team page; per-task target, brand, delivery, additional skills and rules live only under the composer.
- Configuration drafts survive category switches and closing the dialog, and are saved explicitly against a revision. Instant preferences and separately stored credentials have separate copy and lifecycles.
- Saving includes edits that have not blurred yet; validation opens the containing section and focuses the first invalid field. Model renames and delete protection follow the service contract; the client never patches references silently.
- Requests and options are isolated per project and run. A rejected send keeps the draft; after acceptance only the sent content is cleared. Edits during a run belong to the next round and never modify the active configuration.
- Progress comes from real events. Do not fix a stage count, simulate a percentage or derive success from the transport closing. Cancellation and failure are separate states, and a detached run shows no usable stop or submit.
- The default view is this run's immutable delivery. Missing snapshots are explained; only an explicit user switch moves to the project-latest files, and provenance stays visible.
- Manifest, files, preview, source, documents and ZIP share one scope. Late responses from another scope, read failures and copy failures never present old content as success.
- The skill market is a full flow of search, source inspection, download, real installation and management. If an API is not connected, say it is unavailable instead of wiring empty buttons; download state comes from the service, and closing the view does not cancel the job.
- Demo data and real requests are strictly isolated. Entering or leaving the demo never touches real configuration, history or drafts and never calls a model.

## Verification

Run `pnpm build` from the repository root and the relevant root checks for the change. The final check happens in a real browser:

- Real mouse: drawer and modal close, splitter drag, file selection and downloads.
- Real keyboard: Tab/Shift+Tab, arrows, Enter, Esc, shortcuts, IME, focus restore.
- Sizes: wide, both sides of the navigation and workspace breakpoints, compact settings, 640×520; light and dark, long Chinese text and long paths, enlarged text, 200% zoom.
- Motion and surfaces: normal and reduced motion; watch real timing and hit-testing beyond static screenshots.
- Behaviour: settings dirty/validation/conflict/reopen, task draft isolation, clarification, file load errors, history snapshots and skill install states.

Keep screenshots locally in the ignored `design/qa/` directory and record size, theme and data mode; do not commit screenshots or raw inspection data. A DOM click succeeding, an AX tree containing a button or a CSS rule existing does not prove usability — if the tooling cannot send real input, report the check as unverified. UI verification never calls a real model; E2E scheduling follows the root rules.
