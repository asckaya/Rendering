# Rendering

A web design partner where a team of specialised agents turns a request into an inspectable, replayable delivery.

You describe what you need, choose the delivery target, skills and constraints, then watch real collaboration happen. Every round ends with an immutable snapshot — page, design tokens, checks, disagreements and a ZIP — that you can revisit and revise. A conversation resumes from its latest completed page, including editable sources and assets; cancelled turns keep their requirements without replacing delivered code.

## Requirements

Linux or macOS with Bash, ripgrep (`rg`) and Bun ≥ 1.5.0. Both hosts use the same POSIX paths and commands. Native Windows is unsupported. `.bun-version` pins the Bun version used by CI. The monorepo has one `bun.lock`.

```sh
bun install
```

## Commands

```sh
bun run dev              # API from source + Vite, one command
bun run dev:web          # Vite dev server only
bun run dev:server       # API from TypeScript source only
bun run build            # production web build
bun run compile          # standalone server executable in dist/
bun run start            # server from TypeScript source; serves the API and apps/web/dist

bun run typecheck        # tsc across the workspace
bun run lint             # Biome
bun run fix              # Biome safe fixes and formatting
bun run test             # isolated contract tests, no model calls
bun run knip             # unused exports and files
bun run check            # typecheck + lint + test + knip
bun run test:e2e         # browser tests (first run: bunx playwright install chromium)
bun run storybook        # components at http://127.0.0.1:6006
bun run storybook:build  # static component preview under .rendering/storybook
```

One server process serves the API, the SSE stream and the built client from `apps/web/dist`. `bun run dev` runs the API from source and Vite together; production runs `bun run start` after `bun run build`.

`bun run compile` (also invoked by `bun compile`) compiles the HTTP entry ahead of time with Bun's `bun compile` into `dist/rendering-server`, and copies `photon_rs_bg.wasm` and `pdfjs/` (PDF.js CMaps and standard fonts) next to it. It passes `--aot-allow-code-from-disk` so the executable can still load `rendering.config.ts` and on-disk extensions at runtime. The executable reads `config/`, `rendering.config.ts`, `apps/web/dist` and `.rendering/` from the workspace named by `--root` (defaults to the current directory), so build the web client first when the executable should serve the UI. Deploy `rendering-server`, `photon_rs_bg.wasm` and `pdfjs/` together from `dist/`.

## Layout

```text
apps/web/              React UI, browser client and its production build
packages/backend/
  src/core/            domain contracts, ports, storage, skills, workflow primitives
  src/services/        run, settings, expert, skill-library and delivery use cases
  src/modes/http/      HTTP adapter and server entry
  src/workflows/       configurable multi-expert workflows
  src/contracts.ts     browser-safe public contract entry
  tests/               backend and SDK contract tests
rendering.config.ts    repository defaults
config/                product configuration
  workflows/           expert-team orchestration
  experts/<id>/AGENTS.md  role contract per expert
  skills/              bundled product skills and provenance
  design-systems/      brand and design systems (+ optional font-scales.json)
  design-templates/    delivery templates
  standards/           checkable standards (eastern-it.json)
  policies/            demand routing policy (demand-routing.yaml)
  devices.json         optional device matrix overrides (absent = built-in presets)
  mcp.example.json     design-tool MCP servers (copy to .pi/agent/mcp.json)
.agents/skills/        skills for developing this repository (gitignored, restored from skills-lock.json)
design/                UI spec, brand assets, task tracking
```

`config/skills/` holds the skills the product's experts use; `.agents/skills/` holds the skills for working on this repository and is restored locally from `skills-lock.json`.

The web client talks to the server over HTTP and imports only browser-safe types and task schemas from `@rendering/backend/contracts`. Shared resource roots are resolved once at the composition entry and passed down, so moving a package never moves user data.

## Product behaviour

- Global settings cover appearance, model connections and reusable experts. Delivery target, brand, template, theme, font scale, team, additional skills and rules belong to a single task.
- Every round writes an immutable snapshot (page, assets, design source, tokens, report, disagreements, ZIP). History replay reads that snapshot; project-latest is a separate, labelled scope.
- Only `run:done` after a completed delivery counts as success; cancellations, timeouts and transport drops stay distinct.
- Preview renders delivered HTML in an isolated iframe on its own protocol and sandbox. Device modes use real viewports (1440×900, 768×1024, 375×812), scaled and centred.
- Point at a region of the preview to leave a comment bound to that run, scope, file and `data-ui-id`. Comments join the next task as removable context.
- Experts are managed on one page; the skill library covers search, source inspection, install, updates and reference protection through the real service.
- The router selects skills per stage. Unknown names are reported in `matching.md`. Each expert receives its own [task context and tool permissions](config/workflows/README.md#专家上下文). The host owns builds and browser checks.
- Adaptation is checked against a device matrix: desktop, tablet portrait/landscape, foldable folded/unfolded and phone portrait/landscape, with a rotation pass per non-desktop profile.
- Font tiers are three multipliers over a `rem` ramp (`core/design/type-scale.ts`). A project can override any tier in `<project>/font-tiers.json`.
- `config/standards/eastern-it.json` is the IT standard as data; a rule marked `provisional` can only warn.
- Demand routing is a policy file: first matching rule wins, a manual route produces `handoff.md` / `handoff.json`, and integrations notify only when configured.

## Configuration and data

Defaults come from `rendering.config.ts`. Client-saved configuration lives in `.rendering/settings.json`; credentials are written by a dedicated service to `.pi/agent/auth.json` and never returned to the renderer.

Optional policy and standard files are validated with zod and fail fast when malformed:

| File | Shapes | Effect |
| --- | --- | --- |
| `config/devices.json` | `{version:1, remove?, profiles[]}` | adds or overrides device profiles; merged by id over the built-in presets |
| `config/design-systems/<id>/font-scales.json` | `{version:1, ratio?, tiers?}` | the brand ramp and its three multipliers |
| `<project>/font-tiers.json` | same shape | this project's own tiers, overriding the design system per tier |
| `config/standards/eastern-it.json` | `{id, title, version, source, rules[]}` | which rules run, at what severity, with what provenance |
| `config/policies/demand-routing.yaml` | `{version, source, default, integrations?, rules[]}` | who must handle a request, and how to notify them |
| `config/policies/skill-matching.yaml` | `{version, source, maxPerStage}` | how many router-picked skills one stage may carry |

`integrations` holds host/project/env-var names; tokens are read from the environment at send time and never stored in the file.

The bundled model entry uses a loopback gateway as a portable example. Configure your own endpoint and model in the client; saved connections stay in the ignored local settings file. Keep private network addresses, credentials, machine-specific package settings and UI inspection screenshots out of Git.

```text
.rendering/history.db          run history and events
.rendering/projects/<name>/    project workspace and latest-delivery pointer
.rendering/runs/<runId>/       per-round snapshot, manifest and files
```

These directories are user data. Refactors and directory moves never clear history, credentials, projects or installed skills.

The optional design knowledge base stores versioned clauses, components and examples in PostgreSQL with `pgvector`. Set `RENDERING_KNOWLEDGE_DATABASE_URL` (and optionally `RENDERING_EMBEDDING_URL`, `RENDERING_EMBEDDING_MODEL` and `RENDERING_EMBEDDING_API_KEY` for an OpenAI-compatible embedding service). Without an embedding service, retrieval uses PostgreSQL GIN full-text search only; with one, text vectors are written to pgvector and keyword + semantic rankings merge through RRF. Imported originals stay under `.rendering/knowledge/files/`. Running workflows capture the published version ids at start, so later publications never change an in-flight run's evidence.

## HTTP surface

The composer accepts up to six PDF, HTML, TXT, Markdown, JSON, CSS or CSV references (16 MiB per file). PDF text is extracted in-process with `unpdf`/PDF.js, including predefined CJK CMaps, with no external CLI; scanned PDFs are rejected with an explanation. HTML is parsed as reference text without executing scripts. Files live under user-specific `.rendering/imports/attachments/` and are staged into each run's workspace. References carry into later turns and can be removed from the draft; ZIP and image understanding are not included. Uploads use authenticated `POST /attachments`, with metadata at `GET /attachments/:id`.

Continuing from a run retains its requirements, attachment references and an editable copy of its immutable page. Each turn has its own run and snapshot; the sidebar groups turns into one conversation, and previous turns stay in the transcript. Projects carry a display name and pin state in `project.json`; conversations can be renamed and pinned independently. Deleting a conversation removes every turn in its thread; deleting a project stops its runs, then removes its runs, artifacts, preview keys and directory. Renaming a project moves `users/<user>/<slug>` and rewrites that user's run records.

The server exposes REST resources plus an SSE stream, with RFC 9457 problem bodies for errors.

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | liveness plus skill count |
| `POST /runs` | start a run, responds with `text/event-stream` |
| `GET /runs?limit=` | recent runs |
| `GET /runs/{id}?after=` | record plus events after a cursor |
| `GET /runs/{id}/events` | SSE replay from `Last-Event-ID` or `?since=` |
| `GET /session`, `POST /users` | who the token belongs to; admin-only account creation |
| `GET /artifacts/{name}` | delivery file with correct MIME |
| `GET /experts`, `/skills`, `/workflows`, `/capabilities` | catalogs used by the client |
| `GET /knowledge`, `GET /knowledge/sources/{id}` | admin-only knowledge documents, versions and entries |
| `GET /knowledge/search?q=&project=&kind=&limit=` | project-scoped search over published knowledge entries |
| `POST /knowledge/import`, `POST /knowledge/versions/{id}/publish` | admin-only document import and version publish/rollback |
| `GET`/`POST /projects`, `PATCH`/`DELETE /projects/{slug}` | list, create, rename, pin or delete projects |
| `PATCH`/`DELETE /threads/{id}` | rename, pin or delete a conversation thread |
| `POST /runs/{id}/cancel`, `POST /runs/{id}/answers` | run control and question answers |

The service listens on `127.0.0.1`. Every endpoint except `/health` requires `Authorization: Bearer <token>`. A local install bootstraps its token from `/session`. A server issues one per person with `POST /users` and sets `RENDERING_ADMIN_TOKEN` for administration. Runs, projects and artifacts are scoped to the token's owner. The default is one worker. Linux deployments can opt into a cluster with `--workers N` on a fixed port. Run ownership lives in SQLite leases, so any worker can serve a reconnect or resume. Event names (`run:*`, `step:*`, `agent:*`, `question:*`) are a public contract shared by the SSE stream and the client.

## Design providers

`src/core/integrations/` reads external design sources into one `DesignPayload`, so orchestration does not depend on a specific tool.

| Provider | Reads | Notes |
| --- | --- | --- |
| `figma` | fills, text styles, frames as components | token-based; normalises 0–1 channels to hex |
| `penpot` | `get-file` RPC | self-hosted, `baseUrl` required, `Authorization: Token` |
| `opendesign` | project API | payload shape is **assumed** until a real sample is available |

`ui-kits.ts` maps component kits to delivery targets, source files, dependencies and agent guidance. For React + Vite, **Radix UI + Lucide** provides accessible primitives and line icons; **Radix UI + Phosphor** adds duotone icons; **shadcn/ui** seeds local Card and Badge components; **shadcn/ui + Recharts** adds responsive charts.

The optional `ui-ux-pro-max` task skill runs local layout and chart or interaction searches before the visual expert, and writes results to `design/ux-advice.md`. It requires Python 3 and its standard library.

## Verification

`bun run check` covers types, Biome, bun test and Knip. Delivery, settings, skill and workflow changes need contract tests; cross-layer changes need the path from UI through adapters to services and back.

Visual work needs a real browser at wide and compact sizes, light and dark, with mouse, keyboard and reduced motion. Real-model end-to-end runs are scheduled explicitly and never triggered by a build or doc change.

## Commit hooks and CI

`bun install` installs Husky hooks through the `prepare` script. Every commit checks staged whitespace and runs `bun run check` without staging files; failed checks stop the commit.

GitHub Actions runs the checks and builds the server and web client on Linux for pull requests and pushes to `main` with a frozen lockfile, a read-only token and SHA-pinned Actions. These jobs never run a real model or upload local screenshots or settings.

The `main` ruleset is recorded in `.github/rulesets/main.json`: only `asckaya` has a user-specific bypass; other contributors need a pull request, a code-owner approval, resolved threads and all four CI checks. GitHub stores the enforced ruleset separately, so changing the JSON also requires an administrator to update the repository ruleset.

## Documentation

- Client spec: [design/ui-spec.md](design/ui-spec.md)
- Client state, verification and open work: [design/ui-review.md](design/ui-review.md)
- Brand assets: [design/brand/README.md](design/brand/README.md)
- Configuration layers: [config/README.md](config/README.md)
- Workflow configuration: [config/workflows/README.md](config/workflows/README.md)
- Bundled skill provenance: [config/skills/NOTICE.md](config/skills/NOTICE.md)
- Repository rules: [AGENTS.md](AGENTS.md), [web client](apps/web/AGENTS.md), [backend](packages/backend/AGENTS.md)

Visual review uses desktop and phone PNGs from the current browser check. Configure the review expert with an image-capable model and declare `["text", "image"]` as its input. Text-only reviewers receive an explicit limitation, and the report marks screenshot review as incomplete. Repair captures the changed page again before checking the assigned findings.
