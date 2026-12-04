# Design-system packages

A design-system package lives in `config/design-systems/<id>/`:

- `DESIGN.md` — brand rules, tone and confirmed constraints. Required.
- `tokens.json` — machine-readable colour, font, radius and spacing. Required.
- `references.json` — optional context manifest. Without it, no files are injected automatically.

`references.json` has two lists:

```json
{
  "inject": ["assets/manifest.json", "knowledge/rules.json"],
  "catalog": [
    {
      "path": "components/index.json",
      "summary": "component index",
      "usage": "read usage and the matching entry, then its demo",
      "audience": ["ui", "page-designer", "page-checker"]
    }
  ]
}
```

`inject` files are short facts every expert needs, so their text goes into the prompt.
`catalog` files stay on disk. They reach an expert only when the package's `audience`
includes that expert id. Omit `audience` only for a file every role may read.

Only the path, summary and declared `usage` enter that expert's prompt. A role outside
`audience` never sees the file, even when it exists in the package. A catalog path that
does not exist fails package loading instead of silently disappearing.

Pages of layout rules, component measurements and page recipes belong in `catalog`, not
`inject` — otherwise the design system crowds out the task and turns design judgement into
transcription. Skills that only make sense for one brand carry
`metadata.design-systems: "<id>"`; the agent loop hides them when another design system is
active.

## Anchors

`data-ui-id` is build output, not agent input. Static HTML is annotated after composition;
React JSX/TSX source is annotated before its build. The rule covers semantic blocks
(`header`, `nav`, `main`, `footer`, `section`, `article`, `aside`, `form`, `dialog`,
`button`) and preserves ids that already exist. The name comes from the element's id,
`aria-label`, class, heading, or file/tag/order fallback, with numeric suffixes for
duplicates. The agent is told to use semantic tags, not to hand-write anchors.
