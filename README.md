# Rendering

A desktop design partner where a team of specialised agents turns a request into an inspectable, replayable delivery.

You describe what you need, choose the delivery target, skills and constraints for this task, then watch real collaboration happen. Every round ends with an immutable snapshot — page, design tokens, checks, disagreements and a ZIP — that you can revisit, point at, and revise.

## Requirements

Node.js ≥ 26.13.1 and the pinned pnpm. `.node-version` pins the Node.js version used by CI; `package.json` pins pnpm. The monorepo has exactly one `pnpm-lock.yaml`.

```sh
pnpm install
```

## Commands

```sh
pnpm desktop          # Vite + Electron with the backend embedded
pnpm desktop --demo   # isolated demo workspace, no model calls
pnpm desktop:build    # brand assets, type check, renderer and embedded backend
pnpm desktop:start    # start the built client
pnpm ui               # browser renderer against the HTTP adapter
pnpm serve            # HTTP adapter used by the browser renderer

pnpm typecheck        # tsc across the workspace
pnpm lint             # Biome
pnpm test             # isolated contract tests, no model calls
pnpm knip             # unused exports and files
pnpm check            # typecheck + lint + test + knip
```

Desktop runs the backend in-process with Electron's own Node.js, so no separate server is needed. The browser path uses the same application services through the HTTP adapter, with the same contracts.

## Layout

```text
apps/desktop/          React UI, Electron main/preload, desktop build
packages/backend/
  src/core/            domain contracts, ports, storage, skills, workflow primitives
  src/services/        run, settings, expert, skill-library and delivery use cases
  src/modes/           CLI and HTTP adapters
  src/workflows/       configurable multi-expert workflows
  src/contracts.ts     browser-safe public contract entry
  tests/               backend and SDK contract tests
rendering.config.ts    repository defaults
packages/backend/dist  built ESM output (tsdown), what the headless server runs
config/                product configuration
  workflows/           expert-team orchestration
  experts/<id>/AGENTS.md  role contract per expert
  skills/              bundled product skills and provenance
  design-systems/      brand and design systems
  design-templates/    delivery templates
  mcp.example.json     design-tool MCP servers (copy to .pi/agent/mcp.json)
.agents/skills/        skills for developing this repository (gitignored, restored from skills-lock.json)
design/                UI spec, brand assets, task tracking
```

Two skill sets stay apart on purpose: `config/skills/` holds the skills the product's experts use and is versioned with the product; `.agents/skills/` holds the skills for working on this repository and is restored locally from `skills-lock.json`.

The desktop app composes application services through `@rendering/backend` and imports types and task schemas from `@rendering/backend/contracts`; it never reaches into backend internals. Shared resource roots are resolved once at the composition entry and passed down, so moving a package never moves user data.

## Product behaviour

- Global settings cover appearance, model connections and reusable experts. Delivery target, brand, template, theme, font scale, team, additional skills and rules belong to a single task.
- Every round writes an immutable snapshot (page, assets, design source, tokens, report, disagreements, ZIP). History replay reads that snapshot; a project-latest view is a separate, explicitly labelled scope.
- Collaboration progress comes from real events. Only `run:done` after a completed delivery counts as success; cancellations, timeouts and transport drops stay distinct.
- Preview renders the delivered HTML in an isolated iframe on its own protocol and sandbox. Device modes use real viewport sizes (1440×900, 768×1024, 375×812), scaled and centred inside the canvas.
- Point at a region of the preview to leave a comment bound to that run, scope, file and `data-ui-id`. Comments join the next task as removable context; nothing is sent to a model until you send the request.
- The expert team page is the single place to manage experts; the skill library covers search, source inspection, install, updates and reference protection through the real service.

## Configuration and data

Defaults come from `rendering.config.ts`. Client-saved configuration lives in `.rendering/settings.json`; credentials are written by a dedicated service to `.pi/agent/auth.json` and never returned to the renderer.

The bundled model entry uses a loopback gateway as a portable example. Configure your own endpoint and model in the client; saved connections stay in the ignored local settings file. Keep private network addresses, credentials, machine-specific package settings and UI inspection screenshots out of Git.

```text
.rendering/history.db          run history and events
.rendering/projects/<name>/    project workspace and latest-delivery pointer
.rendering/runs/<runId>/       per-round snapshot, manifest and files
```

These directories are user data. Refactors and directory moves never clear history, credentials, projects or installed skills.

## HTTP and IPC surface

Both transports expose the same use cases: REST resources plus an SSE stream, and RFC 9457 style problem bodies for errors.

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | liveness plus skill count |
| `POST /runs` | start a run, responds with `text/event-stream` |
| `GET /runs?limit=` | recent runs |
| `GET /runs/{id}` | record plus events |
| `GET /artifacts/{name}` | delivery file with correct MIME |
| `GET /experts`, `/skills`, `/workflows`, `/capabilities` | catalogs used by the client |
| `POST /runs/{id}/cancel`, `POST /runs/{id}/answers` | run control and question answers |

The service listens on `127.0.0.1` only; read endpoints are open to local processes, write endpoints require the service token. Event names (`run:*`, `step:*`, `agent:*`, `question:*`) are a public contract shared by CLI, SSE and IPC.

## Design providers

`src/core/integrations/` reads external design sources into one `DesignPayload` so the orchestration layer does not depend on a specific tool.

| Provider | Reads | Notes |
| --- | --- | --- |
| `figma` | fills, text styles, frames as components | token-based; normalises 0–1 channels to hex |
| `penpot` | `get-file` RPC | self-hosted, `baseUrl` required, `Authorization: Token` |
| `opendesign` | project API | payload shape is **assumed** until a real sample is available |

`ui-kits.ts` maps `antd`, `element-plus`, `vant` and `arkui` to targets, dependency ranges, entry injection and constraints, so a task picks one instead of hard-coding syntax.

## Verification

`pnpm check` covers types, Biome, Vitest and Knip. Delivery, settings, skill and workflow changes need meaningful contract tests; cross-layer changes need the path from UI through adapters to services and back.

Visual work still needs a real Electron window: mouse, keyboard, wide and compact sizes, light and dark, plus reduced motion. Build success is not visual acceptance. Real-model end-to-end runs are scheduled explicitly and are never triggered by a build or a doc change.

## Commit hooks and CI

`pnpm install` installs Husky's local Git hooks through the `prepare` script. Every commit checks staged whitespace and runs `pnpm check` without changing or staging files automatically. Failed checks stop the commit.

For an existing checkout, run `pnpm prepare` once after pulling the hook setup: pnpm 12 can skip lifecycle scripts when a repeat install has nothing to change.

GitHub Actions runs the same quality checks on pull requests to `main` and pushes to `main`, and builds the desktop renderer and embedded backend on Linux, macOS and Windows. CI uses frozen lockfile installs, a read-only token and SHA-pinned stable Actions; Dependabot proposes weekly Action updates. These jobs never run a real model or upload local screenshots or settings.

The active [`main` ruleset](https://github.com/asckaya/Rendering/rules/27356532) is recorded in `.github/rulesets/main.json`: only `asckaya` has a user-specific bypass for direct pushes. Other contributors need a pull request, a code-owner approval, resolved review threads and all four CI checks. GitHub stores the enforced ruleset separately; after changing the JSON, an administrator must also update the repository ruleset. Private repositories require a GitHub plan that supports rulesets.

## Documentation

- Client spec (visual and interaction baseline): [design/ui-spec.md](design/ui-spec.md)
- Work packages, verification log and open work: [design/ui-review.md](design/ui-review.md)
- Brand assets: [design/brand/README.md](design/brand/README.md)
- Workflow configuration: [config/workflows/README.md](config/workflows/README.md)
- Bundled skill provenance: [config/skills/NOTICE.md](config/skills/NOTICE.md)
- Repository rules: [AGENTS.md](AGENTS.md), [desktop](apps/desktop/AGENTS.md), [backend](packages/backend/AGENTS.md)
