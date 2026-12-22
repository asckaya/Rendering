# Design-system packages

A design-system package lives in `config/design-systems/<id>/`:

- `DESIGN.md` — brand rules, tone and confirmed constraints. Required.
- `tokens.json` — machine-readable colour, font, radius and spacing. Required.
- `references.json` — optional context manifest. Without it, no files are injected automatically.

`references.json` describes files relative to the package directory.

```json
{
  "roots": ["assets", "knowledge"],
  "catalog": [
    {
      "path": "assets/manifest.json",
      "summary": "Approved artwork and usage conditions"
    },
    {
      "path": "components/VISUAL.md",
      "summary": "Layout and media guidance",
      "stages": ["ui", "implement", "review"],
      "targets": ["static-html"]
    }
  ],
  "htmlComponents": "components/index.json"
}
```

`DESIGN.md` carries the brand facts. The workflow supplies the effective page tokens after
theme and task overrides. The business and router steps receive no design package.
Optional `inject` paths are reserved for short facts required by every brand-aware stage.
`catalog` sends paths and summaries only. A stage receives read access to the matching
files and their optional `roots`. Package-level `roots` are shared read-only directories.
Keep private or stage-specific documents outside these directories. Declared paths must
exist inside the package.

`stages` and `targets` restrict the catalog independently. A missing filter permits all.
The workflow uses the job being performed, including during repairs. Renaming the expert
does not change the job's files. Brand-specific skills declare `metadata.design-systems`.

`htmlComponents` points at an index with `runtime` (CSS, JS and tokens), `components`
and `compositions`. Each entry has an id, display name, demo filename and a `check`
with a style marker and optional script marker. Static HTML visual design, implementation
and review get the component names and paths. Demos and runtime files stay on disk.
The static check looks for inline dependencies of actual `data-component` elements.
Requirement coverage and interaction testing are separate checks. Framework projects
use their selected UI kit and installed packages.

## Anchors

`data-ui-id` is build output, not agent input. Static HTML is annotated after composition;
React JSX/TSX source is annotated before its build. The rule covers semantic blocks
(`header`, `nav`, `main`, `footer`, `section`, `article`, `aside`, `form`, `dialog`,
`button`) and preserves ids that already exist. The name comes from the element's id,
`aria-label`, class, heading, or file/tag/order fallback, with numeric suffixes for
duplicates. The agent is told to use semantic tags, not to hand-write anchors.
