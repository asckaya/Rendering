# Product configuration

Everything an expert can read is under `config/`. This file explains how the three layers relate,
so a new rule lands in the right one.

## 1. Principles (prompts and role contracts)

`config/experts/<id>/AGENTS.md` and the prompts in `packages/backend/src/core/agents/prompts/`
state intent and judgment criteria: what the role is for, what a good result looks like, what to do
when information is missing. They are deliberately short of enumerations.

Writable: "必须现代化适配", "判断要有证据", "各设备档都要能用".
Not writable: "不许用渐变", "字号必须是 16px", "按钮必须是胶囊以外的形状" — these are either
brand decisions (layer 2) or opinions nobody agreed to.

## 2. Standards (data)

Concrete, checkable decisions live in files, with provenance:

| File | Holds | Who owns it |
| --- | --- | --- |
| `design-systems/<id>/DESIGN.md` | brand language, colour discipline, component rules, prohibitions | brand |
| `design-systems/<id>/tokens.json` | machine values for colour, type, radius, spacing | brand |
| `design-systems/<id>/font-scales.json` | ramp ratio and the three tier multipliers | design system |
| `standards/<id>.json` | IT interface rules, each with `basis` and `confirmed` / `provisional` | IT + UX |
| `devices.json` | device matrix (size, pointer, hinge, posture) with a source line | frontend |
| `policies/demand-routing.yaml` | who must handle a request, how to notify them | operations |
| `policies/skill-matching.yaml` | per-stage skill cap | orchestration |
| `design-templates/<id>/SKILL.md` | how to build this kind of page, with a finished example | design |
| `ppt-templates/<id>.json` | slide size, fonts, brand colors and footer for editable PPTX output (built-in `eastern`; official `.potx` pending) | brand / document |

Rules that still wait for the customer are marked `provisional`; the checker caps them at `warn`,
so an unconfirmed threshold never blocks a delivery.

## 3. Checks (behaviour and evidence)

`packages/backend/src/workflows/page/checks.ts`, `core/infra/browser-checks.ts` and the axe pass
answer "does it work", not "does it look like the reference":

- **fail** is reserved for broken behaviour: a document that cannot render, sideways scrolling at a
  target device, script errors, a page that ignores the colour mode.
- **warn** covers standards: token usage, IT rules, accessibility findings, clipped text.
- Every finding carries `evidence`; a finding without evidence is an opinion and does not belong in
  the report.

Severity comes from the standard file, not from the checker. To make a rule stricter, raise its
`level` in `standards/<id>.json`; to make it advisory, lower it. The code does not change.

## Changing a rule

1. Is it about intent? → role contract or prompt.
2. Is it a concrete decision someone owns? → the standard file, with `basis` and a status.
3. Is it about behaviour? → a check that measures it and cites evidence.
