# Rendering development conventions

These rules apply to the whole repository. Read [apps/desktop/AGENTS.md](apps/desktop/AGENTS.md) for the desktop app and [packages/backend/AGENTS.md](packages/backend/AGENTS.md) for the backend. The product UI baseline is [design/ui-spec.md](design/ui-spec.md); current client state and open work live in [design/ui-review.md](design/ui-review.md). Distinguish what the spec targets from what the code currently does — a document existing is not proof a feature works.

## Product and architecture

Rendering is a multi-expert AI design workbench: request → experts and skills collaborate → checks → a replayable delivery. The multi-agent architecture is a customer requirement and must not be collapsed into a single-model chat; a fixed workflow is one optional strategy, not a hard-coded stage list for the whole product.

| Location | Responsibility |
| --- | --- |
| `apps/desktop/` | React UI, interaction state, Electron window and restricted system bridge |
| `packages/backend/` | domain core, application services, runtime adapters, CLI and HTTP adapters |
| `rendering.config.ts` | entry configuration shared by CLI, HTTP and Electron |
| `config/` | product assets: `workflows/` orchestration, `experts/<id>/AGENTS.md` role contracts, `skills/`, `design-systems/`, `design-templates/` |
| `.agents/skills/` | skills for developing this repository, restored from `skills-lock.json`; never a product asset root |
| `design/` | product spec, brand assets and task tracking |

- Application services are the domain truth. CLI, HTTP and IPC call the same use cases; transports only parse, validate boundaries and map responses. They never re-implement run, configuration or delivery rules.
- Electron main embeds the backend directly. A normal start needs no separate HTTP server and no second business process. Browser development uses the same services over HTTP.
- Shared resource roots are resolved once by the composition entry and passed in; packages must not guess from `cwd` or chains of `../`. When a module moves, update exports, builds, tests and docs together and leave no compatibility shell.
- `rendering.config.ts`, `config/` and `.rendering/` keep their root locations; every product asset (workflows, skills, design systems, templates) lives under `config/`; `.agents/skills/` stays the local install target of the skills CLI and is never a product asset root. `startBackend(root)` in Electron and the CLI/HTTP workspace resolution follow the same rule.
- Two skill sets are never mixed: `config/skills/` is versioned with the product and read by its experts; `.agents/skills/` is restored locally from `skills-lock.json` and exists for working on this repository.
- Global settings hold reusable models, connections and experts. Design and delivery choices, additional skills and rules belong to a single task. A run stores the options that were effective at start plus an immutable delivery; later edits never rewrite history.

## Analysis and code

1. State the normal contract first: inputs, state owner, invariants, which layer raises errors. Find the root cause before choosing the edit.
2. Internal states that cannot legitimately occur get fixed at the upstream contract, data source or redundant branch — not with fallbacks, repeated null checks, auto-retries or spare data sources.
3. Never fake success, swallow errors, or pass off demo data, stale caches or the project-latest files as the current real result. Cancellation, empty states, accessibility adaptations and explicit user choices need real semantics.
4. Full refactors are fine when they reduce duplication or clarify ownership. Delete dead code and obsolete names; no alias layers for internal old architecture, the `workbench` name or uncommitted compatibility.
5. Target the Chromium/Node that the pinned Electron ships and modern React/TypeScript. Prefer currently maintained official APIs; no legacy-browser polyfills, dual implementations or compatibility branches.
6. Modernisation starts with fewer duplicated states, implicit rules and architectural forks — not with adding libraries or upgrading everything blindly. Check official docs and installed types before choosing an API or version.
7. Types come from domain contracts; external input is validated at boundaries. No `any`, double assertions, `@ts-ignore` or broad catches to dodge a contract problem.
8. Code, comments and user-facing copy only explain current behaviour. Product UI uses names users understand; protocol and technical ids appear only when the user must judge them.
9. Relative imports spell the full extension (`./config.ts`, `./dir/index.ts`). Node resolves ES modules itself and does no extension probing, so the CLI, scripts and tests run the TypeScript source directly; `allowImportingTsExtensions` in the package tsconfig keeps type checking in line. Do not reintroduce a resolve hook, a loader dependency or `.js`-style specifiers for this.

## Collaboration and change boundaries

- Read the relevant implementation, tests, configuration and local AGENTS before editing. Do not change surfaces from a screenshot alone, and do not infer current behaviour from an old README.
- With multiple people or agents working in parallel, establish file ownership first. Preserve other people's uncommitted changes; never reset, revert, rewrite or clean unrelated files. Report overlap and merge deliberately.
- Directory changes must update all imports, package exports, asset lookups, build scripts and commands. No “new directory plus old directory shell”.
- User assets, saved settings, skills and real history are not disposable by default. Cleanup commands in a README are not authorisation to delete; tests use isolated directories and controlled data.
- Credentials go only through the dedicated credential service. They must not appear in docs, screenshots, test fixtures, queries, logs or commits. Examples use placeholders.
- Finish by reporting the concrete behaviour change, what was actually verified, and which capabilities remain unverified. Checks that were not run are named as not run; an end-to-end claim cannot rest on a demo path or a generic model reply.

## Documentation and tooling

### Library documentation: ctx7 CLI

When a question involves the syntax, configuration, installation, migration or specific debugging of a library, framework, SDK, API, CLI or cloud service, fetch current documentation first even if the answer seems known. General concepts, pure business-logic debugging and library-agnostic refactors do not need a lookup.

1. `npx ctx7@latest library <official name> "<full concrete question>"` to resolve a valid id; skip only when the user supplied an `/org/project` id.
2. Choose by exact name, relevance, source reputation, snippet count and score, then `npx ctx7@latest docs <libraryId> "<full concrete question>"`.
3. Use the returned version id when a version matters; at most three commands per question. Never include secrets or other sensitive data in queries.
4. Report quota errors explicitly and suggest `npx ctx7@latest login` or `CONTEXT7_API_KEY`; do not silently answer from memory. Prefer official docs, official repositories and standard texts when web evidence is needed.

### Tools and packages

- Prefer built-in file, search, edit and MCP tools; use the shell for builds, git and complex transforms.
- Search content with `rg` and discover paths with `fd`. The first positional argument is the pattern and the directory is second, e.g. `rg 'pattern' src/`, `fd -e ts . src/`.
- Use `jq` for JSON, `yq` for structured config, `sd` for replacements, `dust` for disk usage and `tldr` for quick manuals. Fall back normally when a tool is missing.
- Node follows the existing pnpm workspace and the single `pnpm-lock.yaml`. Never add npm/bun/yarn lockfiles. `npx ctx7@latest` is a documentation convention, not a package-manager switch.
- Use the existing TypeScript, Biome, Vitest and Knip configuration; do not add a second formatter or linter without a stated benefit and a complete migration.
- Python helpers run through `uv run` / `uvx`; choose the native-dependency tooling only when needed. Avoid adding one-off research dependencies to the project.

## Commands and verification scope

Run from the repository root; scripts follow the root `package.json`. Structure changes must keep these stable entry points:

| Command | Purpose and boundary |
| --- | --- |
| `pnpm install` | install the workspace; check lockfile changes |
| `pnpm desktop --demo` | isolated UI demo, no model calls |
| `pnpm ui` | browser development; does not replace Electron hit-testing |
| `pnpm --filter @rendering/backend build` | backend bundle (`tsdown` → `dist/`), used by the headless server |
| `pnpm desktop:build` | desktop type check, assets, renderer and embedded backend |
| `pnpm desktop:start` | start the built real client |
| `pnpm serve` | headless server from `dist/` (build first); logs to stderr, see `design/deployment.md` |
| `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm knip` | individual checks; root scripts run the applicable workspaces in parallel |
| `pnpm test:coverage` | backend coverage report (`coverage/`, gitignored); adapters and CLI entries are covered end to end, not by unit tests |
| `pnpm check` | the repository's combined check; report the range it actually covered |

Choose verification by risk: documentation changes need link and consistency checks; visual changes need real mouse, keyboard and light/dark screenshots at several sizes; domain changes need meaningful contract tests; cross-layer changes need the path from UI through the adapters to the service and back. Do not write mirrored unit tests for reversible copy or spacing changes.

Real-model tests are separate from UI demos. **Do not run qwen or any real-model end-to-end test automatically.** When explicitly requested, run the model and low-reasoning configuration the user names and record parameters, events and delivery.
