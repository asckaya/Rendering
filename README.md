# Rendering

A web design partner where a team of specialised agents turns a request into an inspectable, replayable delivery.

You describe what you need, choose the delivery target, skills and constraints for this task, then watch real collaboration happen. Every round ends with an immutable snapshot — page, design tokens, checks, disagreements and a ZIP — that you can revisit, point at, and revise.

Continuing a conversation restores the latest completed page in that conversation's ancestry, including editable sources and assets. Cancelled turns preserve the conversation's requirements without replacing its delivered code. Local edits patch that baseline; unrelated modules and design decisions remain in place. Cosmetic review suggestions stay in the report rather than automatically expanding a local edit into a redesign. Failed checks still enter repair, and an explicit request to continue repairing can include suggestions. A new conversation starts independently; missing or damaged selected deliveries are reported rather than replaced with another conversation's files.

## Requirements

Node.js ≥ 26.13.1 and the pinned pnpm. `.node-version` pins the Node.js version used by CI; `package.json` pins pnpm. The monorepo has exactly one `pnpm-lock.yaml`.

```sh
pnpm install
```

## Commands

```sh
pnpm dev              # API from source + Vite, one command
pnpm dev:web          # Vite dev server only
pnpm dev:server       # API from TypeScript source only
pnpm build            # backend bundle + production web build
pnpm start            # built server; serves the API and apps/web/dist

pnpm typecheck        # tsc across the workspace
pnpm lint             # Biome
pnpm fix              # Biome safe fixes and formatting
pnpm test             # isolated contract tests, no model calls
pnpm knip             # unused exports and files
pnpm check            # typecheck + lint + test + knip
pnpm test:e2e         # workbench browser tests (first run: pnpm exec playwright install chromium)
pnpm storybook        # workbench components at http://127.0.0.1:6006
pnpm storybook:build  # static component preview under .rendering/storybook
```

One server process serves the API, the SSE stream and the built client from `apps/web/dist`. `pnpm dev` runs the API from source and Vite together; production runs `pnpm start` after `pnpm build`.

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
packages/backend/dist  built ESM output (tsdown), what the headless server runs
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

Two skill sets stay apart on purpose: `config/skills/` holds the skills the product's experts use and is versioned with the product; `.agents/skills/` holds the skills for working on this repository and is restored locally from `skills-lock.json`.

The web client talks to the server over HTTP and imports only browser-safe types and task schemas from `@rendering/backend/contracts`; it never reaches into backend internals. Shared resource roots are resolved once at the composition entry and passed down, so moving a package never moves user data.

## Product behaviour

- Global settings cover appearance, model connections and reusable experts. Delivery target, brand, template, theme, font scale, team, additional skills and rules belong to a single task.
- Every round writes an immutable snapshot (page, assets, design source, tokens, report, disagreements, ZIP). History replay reads that snapshot; a project-latest view is a separate, explicitly labelled scope.
- Collaboration progress comes from real events. Only `run:done` after a completed delivery counts as success; cancellations, timeouts and transport drops stay distinct.
- Preview renders the delivered HTML in an isolated iframe on its own protocol and sandbox. Device modes use real viewport sizes (1440×900, 768×1024, 375×812), scaled and centred inside the canvas.
- Point at a region of the preview to leave a comment bound to that run, scope, file and `data-ui-id`. Comments join the next task as removable context; nothing is sent to a model until you send the request.
- The expert team page is the single place to manage experts; the skill library covers search, source inspection, install, updates and reference protection through the real service.
- The router picks skills from the real catalog per stage; names that do not exist are dropped and reported in `matching.md`, so a run never claims a skill it did not load.
- Adaptation is checked against a device matrix, not fixed breakpoints: desktop, tablet portrait/landscape, foldable folded/unfolded (CDP hinge + posture) and phone portrait/landscape, with a rotation pass per non-desktop profile. A layout that reflows fluidly and one that uses breakpoints both pass if nothing overflows.
- Font tiers are three multipliers over a `rem` ramp (`core/design/type-scale.ts`). A project can override any tier in `<project>/font-tiers.json`; sizes stay relative so OS text scaling and 200% zoom keep working.
- `config/standards/eastern-it.json` is the IT standard as data. Rules cite their basis; a rule marked `provisional` can never fail a delivery, only warn.
- Demand routing is a policy file, not code: first matching rule wins, a manual route produces `handoff.md` / `handoff.json` and only creates a Jira issue or pushes a reminder when that integration is configured.

## Configuration and data

Defaults come from `rendering.config.ts`. Client-saved configuration lives in `.rendering/settings.json`; credentials are written by a dedicated service to `.pi/agent/auth.json` and never returned to the renderer.

Optional policy and standard files, all validated with zod and failing fast when malformed:

| File | Shapes | Effect |
| --- | --- | --- |
| `config/devices.json` | `{version:1, remove?, profiles[]}` | adds or overrides device profiles; merged by id over the built-in presets |
| `config/design-systems/<id>/font-scales.json` | `{version:1, ratio?, tiers?}` | the brand ramp and its three multipliers |
| `<project>/font-tiers.json` | same shape | this project's own tiers, overriding the design system per tier |
| `config/standards/eastern-it.json` | `{id, title, version, source, rules[]}` | which rules run, at what severity, with what provenance |
| `config/policies/demand-routing.yaml` | `{version, source, default, integrations?, rules[]}` | who must handle a request, and how to notify them |
| `config/policies/skill-matching.yaml` | `{version, source, maxPerStage}` | how many router-picked skills one stage may carry |

`integrations` only holds host/project/env-var names; tokens are read from the environment at send time and never stored in the file.

The bundled model entry uses a loopback gateway as a portable example. Configure your own endpoint and model in the client; saved connections stay in the ignored local settings file. Keep private network addresses, credentials, machine-specific package settings and UI inspection screenshots out of Git.

```text
.rendering/history.db          run history and events
.rendering/projects/<name>/    project workspace and latest-delivery pointer
.rendering/runs/<runId>/       per-round snapshot, manifest and files
```

These directories are user data. Refactors and directory moves never clear history, credentials, projects or installed skills.

## HTTP surface

The composer supports selecting or dropping up to six PDF, HTML, TXT, Markdown, JSON, CSS or CSV references (16 MiB per file). PDF text extraction requires `pdftotext` from Poppler on the server; scanned PDFs need OCR and are rejected with an explanation. HTML is parsed as reference text without executing scripts. Files are stored under user-specific `.rendering/imports/attachments/` directories and staged into each run's workspace. References carry into subsequent turns and can be removed from the draft; ZIP and image understanding are not included. Uploads use authenticated `POST /attachments`, with metadata at `GET /attachments/:id`.

Continue from a selected run to retain its requirements, attachment references and an editable copy of its immutable page delivery. Each turn still has its own run and snapshot, while the sidebar groups turns into one conversation; previous turns remain accessible from the transcript. New Design starts a separate conversation.

Projects carry a display name and pin state in `project.json`; conversations can be renamed and pinned independently of their runs. Deleting a conversation removes every turn in its thread. Deleting a project stops its live or waiting runs, then removes its runs, artifacts, preview keys and project directory. Renaming a project moves `users/<user>/<slug>` and rewrites that user's run records.

The server exposes REST resources plus an SSE stream, with RFC 9457 style problem bodies for errors.

| Endpoint | Purpose |
| --- | --- |
| `GET /health` | liveness plus skill count |
| `POST /runs` | start a run, responds with `text/event-stream` |
| `GET /runs?limit=` | recent runs |
| `GET /runs/{id}` | record plus events |
| `GET /runs/{id}/events` | SSE replay from `Last-Event-ID` or `?since=` |
| `GET /session`, `POST /users` | who the token belongs to; admin-only account creation |
| `GET /artifacts/{name}` | delivery file with correct MIME |
| `GET /experts`, `/skills`, `/workflows`, `/capabilities` | catalogs used by the client |
| `GET`/`POST /projects`, `PATCH`/`DELETE /projects/{slug}` | list, create, rename, pin or delete projects |
| `PATCH`/`DELETE /threads/{id}` | rename, pin or delete a conversation thread |
| `POST /runs/{id}/cancel`, `POST /runs/{id}/answers` | run control and question answers |

The service listens on `127.0.0.1` by default and every endpoint except `/health` requires `Authorization: Bearer <token>`. A local install bootstraps its token from `/session`; a server issues one per person with `POST /users` and sets `RENDERING_ADMIN_TOKEN` for administration. Runs, projects and artifacts are scoped to the token's owner. `--workers N` starts a cluster; run ownership lives in SQLite leases, so any worker can serve a reconnect or a resume. Event names (`run:*`, `step:*`, `agent:*`, `question:*`) are a public contract shared by the SSE stream and the client.

## Design providers

`src/core/integrations/` reads external design sources into one `DesignPayload` so the orchestration layer does not depend on a specific tool.

| Provider | Reads | Notes |
| --- | --- | --- |
| `figma` | fills, text styles, frames as components | token-based; normalises 0–1 channels to hex |
| `penpot` | `get-file` RPC | self-hosted, `baseUrl` required, `Authorization: Token` |
| `opendesign` | project API | payload shape is **assumed** until a real sample is available |

`ui-kits.ts` maps the component kits to supported delivery targets, source files, dependencies, and agent guidance. For React + Vite tasks, choose **Radix UI + Lucide** in the component kit field to use accessible interaction primitives and consistent line icons styled with the active design system. **Radix UI + Phosphor Icons** offers duotone icons for dashboard cards and empty states. **shadcn/ui** seeds local Card and Badge components styled with the selected design system. Choose **shadcn/ui + Recharts** for data dashboards that need responsive charts.

The optional `ui-ux-pro-max` task skill runs local layout and chart or interaction searches before the visual expert when selected for that stage. The visual expert receives the results in `design/ux-advice.md` alongside the project design system. Enable the skill under the task’s Skills & Rules. It requires Python 3 and uses its standard library.

## Verification

`pnpm check` covers types, Biome, Vitest and Knip. Delivery, settings, skill and workflow changes need meaningful contract tests; cross-layer changes need the path from UI through adapters to services and back.

Visual work still needs a real browser at wide and compact sizes, light and dark, with mouse, keyboard and reduced motion. Build success is not visual acceptance. Real-model end-to-end runs are scheduled explicitly and are never triggered by a build or a doc change.

## Commit hooks and CI

`pnpm install` installs Husky's local Git hooks through the `prepare` script. Every commit checks staged whitespace and runs `pnpm check` without changing or staging files automatically. Failed checks stop the commit.

For an existing checkout, run `pnpm prepare` once after pulling the hook setup: pnpm 12 can skip lifecycle scripts when a repeat install has nothing to change.

GitHub Actions runs the same quality checks on pull requests to `main` and pushes to `main`, and builds the server and the web client on Linux, macOS and Windows. CI uses frozen lockfile installs, a read-only token and SHA-pinned stable Actions; Dependabot proposes weekly Action updates. These jobs never run a real model or upload local screenshots or settings.

The active [`main` ruleset](https://github.com/asckaya/Rendering/rules/27356532) is recorded in `.github/rulesets/main.json`: only `asckaya` has a user-specific bypass for direct pushes. Other contributors need a pull request, a code-owner approval, resolved review threads and all four CI checks. GitHub stores the enforced ruleset separately; after changing the JSON, an administrator must also update the repository ruleset. Private repositories require a GitHub plan that supports rulesets.

## Documentation

- Client spec (visual and interaction baseline): [design/ui-spec.md](design/ui-spec.md)
- Client state, verification and open work: [design/ui-review.md](design/ui-review.md)
- Brand assets: [design/brand/README.md](design/brand/README.md)
- Configuration layers (principles / standards / checks): [config/README.md](config/README.md)
- Workflow configuration: [config/workflows/README.md](config/workflows/README.md)
- Bundled skill provenance: [config/skills/NOTICE.md](config/skills/NOTICE.md)
- Repository rules: [AGENTS.md](AGENTS.md), [web client](apps/web/AGENTS.md), [backend](packages/backend/AGENTS.md)

Visual review uses desktop and phone PNGs from the current browser check. Configure the review expert with an image-capable model and declare its input as ["text", "image"] in the model configuration. Text-only reviewers receive an explicit limitation, and the report marks screenshot review as incomplete. Repair captures the changed page again before checking the assigned findings. UI UX Pro Max searches record the scenario and search questions in design/ux-advice.md; the UI handoff identifies which results it adopted.
