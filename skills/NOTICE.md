# Skill provenance

This directory keeps four skills: three from the official Anthropic repository and one from an independent author. All are vendored unchanged.

## From anthropics/skills

- Repository: https://github.com/anthropics/skills
- Commit: `2c5958ecac7cee2b583967a2c4981d0f4a75c579` (2026-11-06)
- Licence: Apache-2.0, with the original `LICENSE.txt` kept in each skill directory

| Skill | Purpose |
| --- | --- |
| `frontend-design` | aesthetic and typographic direction for generated interfaces, away from template output |
| `web-artifacts-builder` | complex React / Tailwind / shadcn/ui deliverables, used for component assembly |
| `webapp-testing` | a real Playwright pass so verification has evidence instead of self-declaration |

## From skills.sh

- Skill page: https://skills.sh/arvindrk/extract-design-system/extract-design-system
- Repository: https://github.com/arvindrk/extract-design-system
- Licence: MIT

| Skill | Purpose |
| --- | --- |
| `extract-design-system` | extract colours, type, spacing, radii and shadows from any site into a token file |

## Installing more skills

Use the official CLI instead of copying files by hand:

```bash
pnpx skills find "design audit"                                    # search
pnpx skills add vercel-labs/agent-skills                           # install into .agents/skills/
pnpx skills use vercel-labs/agent-skills@web-design-guidelines     # read the prompt only
```

The CLI writes into `.agents/skills/`, which this project's loader also reads; the bundled `skills/` directory takes precedence. That directory is gitignored — installs are local and `skills-lock.json` records their sources.

## Considered, not vendored

- `vercel-labs/agent-skills` › `web-design-guidelines` fits the product (UI code review) but the repository ships no licence file, so it is not vendored; fetch the prompt with `pnpx skills use` when needed.
- `pbakaus/impeccable` (Apache-2.0) is a high-quality review vocabulary but is 2.3MB across 63 files, too heavy as a default dependency.

## Maintenance

- Upgrades: `pnpx skills update`, or sync to the upstream commit and keep `LICENSE.txt`.
- First-party skills go into `skills/local/`, isolated from upstream so either side can be replaced wholesale.
- `webapp-testing` and `extract-design-system` ship scripts; install their dependencies (Playwright, Node script deps) as their docs describe — this repository does not install them for you.
