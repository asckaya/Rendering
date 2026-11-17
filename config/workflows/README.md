# Workflow configuration

One YAML file per expert team. Editing these files changes orchestration without touching TypeScript.

## What you can change

| Field | Effect |
| --- | --- |
| `steps[].enabled` | temporarily disable a step |
| `steps` order | execution order |
| `steps[].role` | which expert executes the step |
| `steps[].model` | per-step model override |
| `steps[].tools` | tools available to that role |
| `steps[].skills` / `mcp` | attached skills and external tools |
| `steps[].read` / `write` | files the step may read or write; pointer prompts follow it |
| `steps[].instructions` | extra requirements added to the prompt |
| `steps[].params` | step parameters such as `maxRounds` |

## Constraints

- `kind` must be one of `internal | agent | checks | browser | repair | deliver`.
- `classify`, `match-skills` and `route-demand` are the decision steps: the first plans stages, the
  second validates the router's skill picks against `config/skills/`, the third applies
  `config/policies/demand-routing.yaml`. Leaving `route-demand` out means every request runs.
- Device widths are not a step parameter any more: the browser check reads the device matrix from
  `config/devices.json` (built-in presets when absent).
- Step `id` values must be unique.
- A malformed file fails fast and names the offending line and field.
