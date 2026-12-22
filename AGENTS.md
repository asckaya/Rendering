# Rendering development conventions

These rules apply to the whole repository. Read [apps/web/AGENTS.md](apps/web/AGENTS.md) for the web client and [packages/backend/AGENTS.md](packages/backend/AGENTS.md) for the backend. The product UI baseline is [design/ui-spec.md](design/ui-spec.md); current client state and open work live in [design/ui-review.md](design/ui-review.md). Distinguish what the spec targets from what the code currently does — a document existing is not proof a feature works.

## Product and architecture

Rendering is a multi-expert AI design workbench: request → experts and skills collaborate → checks → a replayable delivery. The multi-agent architecture is a customer requirement and must not be collapsed into a single-model chat; a fixed workflow is one optional strategy, not a hard-coded stage list for the whole product.

| Location | Responsibility |
| --- | --- |
| `apps/web/` | React UI, interaction state and the browser client |
| `packages/backend/` | domain core, application services, runtime adapters and the HTTP adapter |
| `rendering.config.ts` | entry configuration shared by the server and its scripts |
| `config/` | product assets: `workflows/` orchestration, `experts/<id>/AGENTS.md` role contracts, `skills/`, `design-systems/`, `design-templates/` |
| `.agents/skills/` | skills for developing this repository, restored from `skills-lock.json`; never a product asset root |
| `design/` | product spec, brand assets and task tracking |

- Application services are the domain truth. The HTTP adapter and the web client call the same use cases; the transport only parses, validates boundaries and maps responses. It never re-implements run, configuration or delivery rules.
- One server process serves both the API and the built web client. There is no second business process and no desktop shell.
- Shared resource roots are resolved once by the composition entry and passed in; packages must not guess from `cwd` or chains of `../`. When a module moves, update exports, builds, tests and docs together and leave no compatibility shell.
- `rendering.config.ts`, `config/` and `.rendering/` keep their root locations; every product asset (workflows, skills, design systems, templates) lives under `config/`; `.agents/skills/` stays the local install target of the skills CLI and is never a product asset root. The HTTP entry and its scripts resolve the workspace the same way.
- Two skill sets are never mixed: `config/skills/` is versioned with the product and read by its experts; `.agents/skills/` is restored locally from `skills-lock.json` and exists for working on this repository.
- Global settings hold reusable models, connections and experts. Design and delivery choices, additional skills and rules belong to a single task. A run stores the options that were effective at start plus an immutable delivery; later edits never rewrite history.

## Analysis and code

1. State the normal contract first: inputs, state owner, invariants, which layer raises errors. Find the root cause before choosing the edit.
2. Internal states that cannot legitimately occur get fixed at the upstream contract, data source or redundant branch — not with fallbacks, repeated null checks, auto-retries or spare data sources.
3. Never fake success, swallow errors, or pass off demo data, stale caches or the project-latest files as the current real result. Cancellation, empty states, accessibility adaptations and explicit user choices need real semantics.
4. Full refactors are fine when they reduce duplication or clarify ownership. Delete dead code and obsolete names; no alias layers for internal old architecture or uncommitted compatibility.
5. Target the Bun version the server runs on and current Chromium browsers, with modern React/TypeScript. Prefer currently maintained official APIs; no legacy-browser polyfills, dual implementations or compatibility branches.
6. Modernisation starts with fewer duplicated states, implicit rules and architectural forks — not with adding libraries or upgrading everything blindly. Check official docs and installed types before choosing an API or version.
7. Types come from domain contracts; external input is validated at boundaries. No `any`, double assertions, `@ts-ignore` or broad catches to dodge a contract problem.
8. Code, comments and user-facing copy only explain current behaviour. Product UI uses names users understand; protocol and technical ids appear only when the user must judge them.
9. Relative imports spell the full extension (`./config.ts`, `./dir/index.ts`). Bun runs the TypeScript source directly, so scripts and tests need no build step; `allowImportingTsExtensions` in the package tsconfig keeps type checking in line. Do not reintroduce a resolve hook, a loader dependency or `.js`-style specifiers for this.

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

1. `bunx ctx7@latest library <official name> "<full concrete question>"` to resolve a valid id; skip only when the user supplied an `/org/project` id.
2. Choose by exact name, relevance, source reputation, snippet count and score, then `bunx ctx7@latest docs <libraryId> "<full concrete question>"`.
3. Use the returned version id when a version matters; at most three commands per question. Never include secrets or other sensitive data in queries.
4. Report quota errors explicitly and suggest `bunx ctx7@latest login` or `CONTEXT7_API_KEY`; do not silently answer from memory. Prefer official docs, official repositories and standard texts when web evidence is needed.

### Tools and packages

- Prefer built-in file, search, edit and MCP tools; use the shell for builds, git and complex transforms.
- Search content with `rg` and discover paths with `fd`. The first positional argument is the pattern and the directory is second, e.g. `rg 'pattern' src/`, `fd -e ts . src/`.
- Use `jq` for JSON, `yq` for structured config, `sd` for replacements, `dust` for disk usage and `tldr` for quick manuals. Fall back normally when a tool is missing.
- The repository uses the Bun workspace in `package.json` and the single `bun.lock`. Never add npm/pnpm/yarn lockfiles; `bunx` runs one-off CLIs.
- Use the existing TypeScript, Biome, `bun test` and Knip configuration; do not add a second formatter or linter without a stated benefit and a complete migration.
- Python helpers run through `uv run` / `uvx`; choose the native-dependency tooling only when needed. Avoid adding one-off research dependencies to the project.

## Commands and verification scope

Run from the repository root; scripts follow the root `package.json`. Structure changes must keep these stable entry points:

| Command | Purpose and boundary |
| --- | --- |
| `bun install` | install the workspace; check lockfile changes |
| `bun run dev` | API from TypeScript source and Vite together |
| `bun run dev:web` | Vite dev server only |
| `bun run dev:server` | API from TypeScript source only |
| `bun run build` | production web build; the server runs its TypeScript source directly |
| `bun run compile` / `bun compile` | compile the server ahead of time with `bun compile` into `dist/rendering-server` (+ `photon_rs_bg.wasm`); it reads `--root` workspace assets and loads on-disk config through `--aot-allow-code-from-disk`, see `design/deployment.md` |
| `bun run start` | headless server from `packages/backend/src/` (no build step); logs to stderr, see `design/deployment.md` |
| `bun run typecheck`, `bun run lint`, `bun run test`, `bun run knip` | individual checks; root scripts run the applicable workspaces in parallel |
| `bun run test:coverage` | backend coverage report (`coverage/`, gitignored); adapters and entry points are covered end to end, not by unit tests |
| `bun run check` | the repository's combined check; report the range it actually covered |

Choose verification by risk: documentation changes need link and consistency checks; visual changes need real mouse, keyboard and light/dark screenshots at several sizes; domain changes need meaningful contract tests; cross-layer changes need the path from UI through the adapters to the service and back. Do not write mirrored unit tests for reversible copy or spacing changes.

Real-model tests are separate from UI demos. **Do not run qwen or any real-model end-to-end test automatically.** When explicitly requested, run the model and low-reasoning configuration the user names and record parameters, events and delivery.

## 当前工作交接

- 新会话先读 `HANDOFF.md`：记录「东航数字员工内网部署改造」与「兼容师哥 GitHub Bun 版（asckaya/Rendering）」已完成/未完成的工作、验证结果、环境说明与遗留项。
- 原会话导出备份在 `.handoff/session-export-2026-12-21.json`。
