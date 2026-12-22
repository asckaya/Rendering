# Rendering Web

React 19, TypeScript and Vite build the interface; the server serves it from `apps/web/dist` together with the API. The repository is a small Bun workspace: `packages/backend` carries the core services and the HTTP adapter, and `apps/web` is its own package.

Run from `rendering/`:

```sh
bun install
bun run dev                      # API from source + Vite
# or in two terminals: bun run dev:server and bun run dev:web
bun run build                    # backend bundle + production web build
bun run --filter @rendering/web lint
```

Development and build need Bun ≥ 1.5.0. There is no desktop shell and no second business process.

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

## Services and configuration

The client talks to the server over HTTP and consumes the SSE event stream; the server owns every use case. Delivered pages are served from the server's preview origin inside an isolated iframe.

`rendering.config.ts` holds defaults; saved settings go to `.rendering/settings.json` and credentials to `.pi/agent/auth.json`, which the browser never sees. History lives in `.rendering/history.db`, project workspaces in `.rendering/projects/`, and per-round immutable deliveries in `.rendering/runs/<runId>/`.

The Vite loopback proxy reads the service token so keys never reach React.

The workflow panel shows the real configuration; a step kind the executor does not implement fails explicitly and cannot be selected in settings.

## Visual assets

The primary mark, the three concept groups and size previews live in [design/brand](../../design/brand/README.md). The brand script generates the SVGs and the favicon.

The visual and interaction baseline is the [client spec](../../design/ui-spec.md); implementation status is tracked in [ui-review.md](../../design/ui-review.md).
