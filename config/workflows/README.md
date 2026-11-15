# Workflow configuration

One YAML file per expert team. Editing these files changes orchestration without touching TypeScript.

## What you can change

| Field | Effect |
| --- | --- |
| `steps[].enabled` | temporarily disable a step |
| `steps` order | execution order |
| `steps[].role` / `roles` | who executes the step |
| `steps[].model` | per-step model override |
| `steps[].tools` | tools available to that role |
| `steps[].skills` / `mcp` | attached skills and external tools |
| `steps[].read` / `write` | files the step may read or write; pointer prompts follow it |
| `steps[].instructions` | extra requirements added to the prompt |
| `steps[].params` | step parameters such as `maxRounds` or `widths` |

## Constraints

- `kind` must be one of `internal | agent | fanout | checks | browser | repair | deliver`.
- Step `id` values must be unique.
- A malformed file fails fast and names the offending line and field.
