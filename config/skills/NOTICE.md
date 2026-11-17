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
- Commit: `2c5958ecac7cee2b583967a2c4981d0f4a75c579` (2026-11-06)
- Licence: Apache-2.0, with the original `LICENSE.txt` kept in each skill directory

| Skill | Purpose |
| --- | --- |
| `frontend-design` | aesthetic and typographic direction for generated interfaces, away from template output |
| `web-artifacts-builder` | complex React / Tailwind / shadcn/ui deliverables, used for component assembly |
| `webapp-testing` | a real Playwright pass so verification has evidence instead of self-declaration |

### From skills.sh

- Skill page: https://skills.sh/arvindrk/extract-design-system/extract-design-system
- Repository: https://github.com/arvindrk/extract-design-system
- Licence: MIT

| Skill | Purpose |
| --- | --- |
| `extract-design-system` | extract colours, type, spacing, radii and shadows from any site into a token file |

### From wshobson/agents

- Repository: https://github.com/wshobson/agents
- Licence: MIT

| Skill | Purpose |
| --- | --- |
| `visual-design-foundations` | typography scale, colour systems, spacing and iconography that the UI expert turns into tokens |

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

`webapp-testing` and `extract-design-system` ship scripts; install their dependencies (Playwright,
Node script deps) as their docs describe — this repository does not install them for you.
