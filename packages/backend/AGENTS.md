# Backend development conventions

This file lives in `packages/backend/` and adds domain, service and HTTP rules to the root [AGENTS.md](../../AGENTS.md). Product requirements live in the [client spec](../../design/ui-spec.md); API details in the root [README](../../README.md). Documents never replace the actual schema, service and test contracts.

## Layers and composition

| Layer | Owns | Does not own |
| --- | --- | --- |
| `src/core/` | domain types, invariants, ports, workflow execution and reusable primitives | UI state, HTTP responses, browser windows |
| `src/services/` | use-case composition, effective configuration, run control, settings, skill library and delivery transactions | duplicated protocol routes, front-end visual decisions |
| `src/modes/http/` | request boundaries, auth, HTTP/SSE, static client hosting and error mapping | its own copy of business facts |
| runtime and external-tool adapters | implement the real ports and map third-party results into domain types | spreading third-party SDK types across the app |

- The HTTP entry composes the same services. Shared resource roots are injected once from the entry; configuration, skills, workflows and run directories are never guessed from package depth.
- The backend never depends on `apps/web`. Cross-package access goes through explicit exports and public contracts, not long `../../../src` chains.
- `src/contracts.ts` is type-checked as part of the web build, so everything it reaches must stay dependency-light: browser-facing DTOs live in `src/services/*-types.ts` or light `src/core/` modules, and the services implement those shapes. Never derive a public type as `ReturnType<typeof createService>` or `Awaited<ReturnType<...["method"]>>` — that pulls the whole implementation graph (model SDKs, browser pool, `jira.js`) into the client type check and was measured at 6742 files / 1.2 GB for a browser build.
- Every state has one owner. Persisted records, the active-run table and events are reconciled in services; clients and the HTTP adapter do not each infer the terminal state.
- Multi-agent, configurable experts are not optional. Workflows may be fixed, dynamic, parallel, conditionally skipped or repairing; step counts are not a domain invariant.

## Contracts, errors and modernisation

- Establish the normal invariant and the first upstream violation, then fix the implementation. Do not hide internal errors behind default empty arrays, backup models, automatic target switches or project-latest files.
- Validate external input at boundaries with schemas; use validated types inside. Distinguish missing, explicit `null`, empty and auto-selected values so validator defaults never quietly change inheritance.
- Errors carry a stable code and an understandable message, plus cause, fields or retry hints where useful. Cancellation, timeouts, configuration errors, external failures and storage failures are handled separately, not by matching strings.
- `catch` only adds context, cleans up, maps explicitly or implements a real recovery path. Never swallow, return success placeholders, silently fall back to mocks or record a missing result as complete.
- Retries need explicit eligibility, attempt counts, cancellation and idempotency boundaries. Logic errors, invalid configuration, stale references and deterministic check failures fail immediately.
- Use currently maintained Node/SDK APIs and strict TypeScript, checking the installed version's real types, docs and runtime constraints. No compatibility structures for old Node, old packages or the retired `workbench` name.
- No `any`, double assertions or wide types pushing boundary validation onto callers. Whole refactors are welcome when they remove duplicated rules; do not pre-build plugin frameworks for hypothetical futures.

## Runs, events and questions

- Resolve and persist the effective configuration when a run starts; later settings, expert or skill changes only affect new runs. Task override merging is defined in one service and tested.
- Locks and queues belong to services when a project shares a writable workspace. Queue positions come from the real queue; cancelling a queued or running item releases resources without lingering handles.
- Domain events are the public contract shared by the SSE stream and the client. Transport wrappers, disconnects and client closes are not `run:done`; success is emitted only when the use case completes.
- Step ids, execution attempts, parallel branches and terminal states must join accurately. Retries are not deduplicated by title; when the contract cannot express an attempt, extend the contract instead of guessing in the UI.
- Failures and skips carry reasons; durations, tool data and progress report only what is actually available. Cache fingerprints are not hit rates, and token or cost figures are never invented.
- Questions bind to a form id and accept answers only for a pending form on a controllable run; duplicate, late or wrong-run answers get explicit results. Answering later is a client collapse; only a domain skip continues the run.
- Stop requests first and confirms after; a timeout is not a user cancellation. Window close and process exit have explicit cleanup so transports never produce different business outcomes.
- After a process restart, historical state and live runs are exposed separately; never report “stop requested” for a run with no live process.

## Configuration and credentials

- Global configuration holds models/connections, reusable experts and skill sources; delivery target, brand, template, additional skills and rules arrive as task options and are never written back globally.
- Saves are revision-guarded; conflicts return explicitly and keep the caller's draft. A successful save returns the normalised full snapshot that becomes the new baseline.
- Validate reference integrity: unique model aliases, renamed experts updated together, in-use models undeletable, at least one usable model, skills and tools that actually exist, compatible target and UI kit.
- Validate the whole configuration before committing; invalid input is never half-written. Keep files, memory and the derived catalog explainable when an update fails instead of returning fake success.
- Credentials use a dedicated service with restricted writes; reads only report state and never return keys. A provider whose configuration was never persisted does not accept a key that could not be used.
- Never leak credentials into errors, logs, events, source URLs, lockfiles or test artefacts; redact uniformly at the explicit boundary.

## Delivery and history

- Delivery has exactly one finishing path: produce real files and assets, write the immutable snapshot and manifest, commit history, then emit the single completion event. Any failure prevents `run:done`.
- HTML, assets, design source, tokens, report, disagreements, source and ZIP belong to the same run. ZIP is built and transferred as bytes; manifest sizes and hashes match real content.
- Project “latest delivery” is an explicit separate scope, never an implicit fallback for a missing run snapshot. Missing snapshot, path traversal, corrupt file and absent file are reported separately.
- A snapshot is never overwritten by the next round, and preview reads never fall back to the current workspace. Running A, then B, then reviewing A is a required regression case.
- Preview uses an isolated origin with explicit MIME/CSP; path normalisation, range validation and symlink handling happen at the service boundary. The renderer sandbox is not a substitute for file-boundary checks.
- Check results keep pass/warn/fail with evidence. If a failed artifact or partial content is viewable, label it as such instead of upgrading “files exist” into a successful delivery.

## Skill library and external SDKs

- Bundled, user-imported and market-managed skills have explicit source and ownership. The market installs into the Rendering-managed directory by default and never scans or writes another agent's global directory.
- Use the verified public `skills` SDK: read the installed exports and types, and validate discovery, source resolution, install, listing, update and removal separately rather than inventing APIs from CLI names.
- Source resolution feeds the UI with the real name, content, repository, path and version; display and installation use the same resolved identity so previewing A cannot install B.
- Progress, warnings, per-item failures and cancellation are exposed by the domain service. A successful return that contains `failed` is not ignored; cancellation that only takes effect between steps keeps “cancelling” until confirmed.
- A completed install refreshes the real skill directory before the skill becomes selectable. Conflicts are not silently overwritten and unknown versions or licences are not invented. Unimplemented check/update capabilities are reported as unavailable.
- Check expert references, task usage and local modifications before removing or updating. Removing an import source never deletes user files, bundled skills are never uninstalled, and content already resolved by a running task is immutable.
- Download, staging, writing and directory refresh are service-owned with traceable failures and accurate partial results. Do not add a second business process or run shell commands from the renderer for the skill market.

## Testing and verification

Tests verify domain invariants and real boundaries, not a restatement of the implementation. Prioritise:

- configuration inheritance and per-task overrides, explicit nulls, rename/delete references, revision conflicts and invalid input leaving no partial write;
- per-project queueing, cancel/timeout/failure, unique terminal states, live-run recovery, late or duplicate answers and resource release;
- dynamic steps, parallel and retry joins, real event sequences, SSE chunking and completion, and IPC/HTTP contract parity;
- write or history failures never emitting success; A/B snapshot isolation, asset reads, ZIP bytes, path traversal and corrupt files;
- skill source and install scope, name conflicts, warnings and partial failures, cancelling waits, directory refresh, reference protection and local modifications.

Use temporary directories, isolated databases and controlled runtime/SDK doubles; doubles never reach real paths. Root `pnpm check` covers backend types, Biome, Vitest and Knip; run `pnpm build` when the client contract changes.

Report official-API verification, unit/contract tests and real-model E2E separately. Real qwen low-reasoning E2E is deferred by the user and is never triggered automatically; when explicitly requested, record parameters, events, checks and the immutable delivery. Analyse the invariant and root cause when a test fails — do not turn red into green by adding a spare success path.
