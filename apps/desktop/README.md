# Rendering Desktop

React 19, TypeScript and Vite build the interface; Electron provides the window, menu, secure IPC and the embedded backend. The repository is a small pnpm workspace: `packages/backend` carries the core services, CLI and HTTP adapters, and `apps/desktop` is its own package.

Run from `rendering/`:

```sh
pnpm install
pnpm desktop                 # dev: Vite + Electron + embedded backend
pnpm desktop --demo          # demo workspace, no model calls
pnpm desktop:build           # brand assets, type check, renderer and backend build
pnpm desktop:start           # start from build output
pnpm --filter @rendering/desktop lint   # desktop checks
```

Development and build need Node.js ≥ 22.20. Inside Electron the backend runs on Electron's own Node.js, with no extra service or external Node process. There is no installer package yet.

## Interface

- A standalone home for starting a design: multi-line title, request suggestions, projects and history.
- Drawer navigation in narrow windows; the workspace switches between conversation and preview when space runs out. Conversation, files and settings scroll independently.
- Real run events drive progress, expert output, tool calls, interruptions and clarification forms.
- Files come from the actual delivery manifest; HTML, source, Markdown, JSON and token previews support refresh, copy and download.
- Page preview at 1440×900, 768×1024 and 375×812, fitting the canvas, with a draggable splitter.
- Global settings for appearance and model connections; the expert team page manages experts; delivery, brand, template, skills and rules are chosen per task under the composer.
- Skill library with search, source review, real SDK install and removal, writing into the project skill directory.
- Light, dark and follow-system appearance; motion respects the system reduce-motion preference.

Shortcuts: `⌘N` new design, `⌘K` search, `⌘B` sidebar, `⌘,` settings, `⌘Enter` send, `⌘.` stop. In narrow windows `Esc` closes the drawer.

The demo workspace only uses clearly labelled front-end fixtures; it never writes real history or spends model budget.

## Services and configuration

`electron/backend.ts` forwards IPC requests to the core application services. Events use the same domain contract; nothing goes over HTTP inside Electron. The restricted preload exposes only allowed request, run and cancel operations. Delivered pages are served through the separate `rendering-preview:` protocol inside an isolated iframe.

`rendering.config.ts` holds defaults; saved settings go to `.rendering/settings.json` and credentials to `.pi/agent/auth.json`, which the renderer never sees. History lives in `.rendering/history.db`, project workspaces in `.rendering/projects/`, and per-round immutable deliveries in `.rendering/runs/<runId>/`.

Browser preview still works through the standalone HTTP adapter: run `pnpm serve` and `pnpm ui`. The Vite loopback proxy reads the service token so keys never reach React. `http://127.0.0.1:5173/?demo=1` opens the demo directly.

The workflow panel shows the real configuration; a step kind the executor does not implement fails explicitly and cannot be selected in settings.

## Visual assets

The primary mark, the three concept groups and size previews live in [design/brand](../../design/brand/README.md). The brand script generates the SVGs, favicons and the padded Dock icon.

The visual and interaction baseline is the [client spec](../../design/ui-spec.md); implementation status is tracked in [ui-review.md](../../design/ui-review.md).
