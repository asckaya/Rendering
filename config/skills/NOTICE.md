# Product skills

Skills in this directory belong to the product: the experts the application runs read them. They are
versioned with the product, so a run on any machine sees the same instructions.

The repository's own development skills live in `.agents/skills/` instead — installed by the skills
CLI, gitignored, restored from `skills-lock.json`. The two sets are never mixed: what an expert may
use is decided here, not by whatever the developer happens to have installed.

## Vendored

All vendored skills are kept unchanged.

### From anthropics/skills

- Repository: https://github.com/anthropics/skills
- Licence: Apache-2.0, with the original `LICENSE.txt` kept in each skill directory
- Older batch: `2c5958ecac7cee2b583967a2c4981d0f4a75c579` (2026-11-06)
- Current batch: `e4bb5d960d87126ff3b3a8af1a104b7db67560ba` (2026-11-16)

| Skill | Commit | Purpose |
| --- | --- | --- |
| `frontend-design` | older | aesthetic and typographic direction for generated interfaces, away from template output |
| `web-artifacts-builder` | older | complex React / Tailwind / shadcn/ui deliverables, used for component assembly |
| `webapp-testing` | older | a real Playwright pass so verification has evidence instead of self-declaration |
| `theme-factory` | current | theme + token packs for slides, docs and HTML; the blueprint for the six default theme families |
| `pptx` | current | reading, editing and generating `.pptx` / `.potx`; the PPT template requirement, not yet wired to a workflow |
| `skill-creator` | current | turn a repeated job into a reusable skill; the mechanism behind "把规范和组件整理成可复用的 agent" |

### From skills.sh

- Skill page: https://skills.sh/arvindrk/extract-design-system/extract-design-system
- Repository: https://github.com/arvindrk/extract-design-system
- Licence: MIT

| Skill | Purpose |
| --- | --- |
| `extract-design-system` | extract colours, type, spacing, radii and shadows from any site into a token file |

### From wshobson/agents

- Repository: https://github.com/wshobson/agents
- Licence: MIT, with the repository `LICENSE` copied into each skill directory
- Older batch: `visual-design-foundations`
- Current batch: `9c61ab243def98f72da12abd41cfcf5bcd91af9d` (2026-11-08)

| Skill | Purpose |
| --- | --- |
| `visual-design-foundations` | typography scale, colour systems, spacing and iconography that the UI expert turns into tokens |
| `design-system-patterns` | token layers, theming infrastructure and component API conventions |
| `interaction-design` | microinteractions, motion, transitions and feedback states |
| `accessibility-compliance` | WCAG 2.2 checks the reviewer can cite instead of asserting |
| `web-component-design` | React / Vue / Svelte component patterns, composition and CSS strategy |
| `mobile-ios-design` | iOS HIG and SwiftUI patterns, for phone and tablet deliverables |
| `mobile-android-design` | Material Design 3 and Jetpack Compose patterns, for the same deliverables |

### From owl-listener/designer-skills

- Repository: https://github.com/owl-listener/designer-skills
- Licence: MIT, with `LICENSE.txt` kept in each skill directory

| Skill | Purpose |
| --- | --- |
| `information-architecture` | content structure, hierarchy, labelling and the navigation model |
| `user-flow-diagram` | screen-level paths, decision points and branch logic |
| `wireframe-spec` | content priority, component placement and responsive annotations, before visual design |
| `layout-grid` | columns, gutters, margins and breakpoint behaviour of the page grid |

## First-party

Nothing yet. Write one only when no upstream skill covers the job: first-party skills would state how
this product does a job, not general design advice. Put them under `local/` so they can be replaced
without touching vendored ones.

### UI UX Pro Max adaptation

`local/ui-ux-pro-max` uses the upstream [UI UX Pro Max Skill](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill)
search core and three unchanged datasets from revision `a242a3ed43da69dd0bcf265f54a6082111ec1988`.
The original MIT licence is included. Rendering's wrapper exposes targeted visual advice.
Enable it as an additional skill for a task that needs it.

## Installed at run time

The in-app skill library installs from skills.sh into `.agents/skills/`, the directory the skills SDK
resolves for project scope. That directory is shared with the development CLI and is gitignored;
`skills-lock.json` records what is installed. A bundled skill and an install with the same name are
not merged — the bundled one wins, because `config/skills` comes first among the skill roots.

## Adding a skill

1. Vendored upstream skill: copy the directory unchanged, keep `LICENSE.txt`, add a row above.
2. First-party skill: put it under `local/`, with a `description` that states when to use it.
3. Reference it from an expert in `rendering.config.ts`. An expert that names a skill which does not
   exist fails the run at start instead of silently loading nothing.

`webapp-testing`, `extract-design-system`, `pptx` and `skill-creator` ship scripts; install their
dependencies (Playwright, Node script deps, `python-pptx`) as their docs describe — this repository
does not install them for you.

`extract-design-system` ships without a `LICENSE.txt`; its licence is recorded above (MIT) and the
upstream file is expected to be added when the skill is next updated.

## How a skill reaches a run

Skills are no longer attached only by hand. The router sees the whole catalog (name + one-line
description) and may pick skills per stage; `packages/backend/src/workflows/page/prompts.ts` then
drops every name that is not in this directory and records the misses in `matching.md`. Expert
defaults in `rendering.config.ts` still apply, so a router that stays silent changes nothing.
