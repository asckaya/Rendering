/**
 * Where a run actually spent its time.
 *
 * Reads the run journal and prints one row per step: wall clock, model turns, tokens and tool
 * time, then a phase roll-up (understand / design / build / check / deliver). The journal is
 * the only source; nothing here re-derives durations from logs.
 *
 *   bun run run:timeline                 latest run
 *   bun run run:timeline <runId|prefix>  one run
 */

import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';

interface Event {
  readonly at: number;
  readonly type: string;
  readonly payload: Record<string, unknown>;
}

const PHASES: readonly (readonly [string, readonly string[]])[] = [
  ['识别', ['classify', 'match-skills', 'route-demand', 'discover']],
  ['装配', ['assemble', 'baseline', 'plan', 'brief']],
  ['设计', ['business', 'brand', 'ux', 'ui', 'spec', 'implement']],
  ['构建', ['scaffold', 'install', 'build', 'compose']],
  ['检查', ['verify', 'verify-browser', 'review', 'critique']],
  ['返工', ['refine', 'rework']],
  ['交付', ['deliver']],
];

const database = new DatabaseSync('.rendering/history.db', { readOnly: true });
const wanted = process.argv[2];

const run = wanted
  ? database
      .prepare(
        'SELECT id, project, status, started_at, duration_ms FROM runs WHERE id LIKE ? ORDER BY started_at DESC LIMIT 1',
      )
      .get(`${wanted}%`)
  : database
      .prepare(
        'SELECT id, project, status, started_at, duration_ms FROM runs ORDER BY started_at DESC LIMIT 1',
      )
      .get();

if (run === undefined) {
  console.error(wanted ? `找不到 run：${wanted}` : '还没有任何 run');
  process.exit(1);
}

const id = String(run.id);
const rows = database
  .prepare('SELECT at, type, payload FROM events WHERE run_id = ? ORDER BY at, rowid')
  .all(id) as unknown as { at: number; type: string; payload: string }[];
// The journal stores each event payload as JSON text; reading it without parsing silently drops every row.
const events: Event[] = rows.map((row) => ({
  at: row.at,
  type: row.type,
  payload: JSON.parse(row.payload) as Record<string, unknown>,
}));

const steps = new Map<
  string,
  {
    title: string;
    ms: number;
    turns: number;
    input: number;
    output: number;
    cached: number;
    cacheWrite: number;
    reasoning: number;
    total: number;
    toolMs: number;
    tools: number;
  }
>();
for (const row of events) {
  const step = typeof row.payload.step === 'string' ? row.payload.step : '';
  if (step.length === 0) continue;
  const state = steps.get(step) ?? {
    title: step,
    ms: 0,
    turns: 0,
    input: 0,
    output: 0,
    cached: 0,
    cacheWrite: 0,
    reasoning: 0,
    total: 0,
    toolMs: 0,
    tools: 0,
  };
  steps.set(step, state);
  if (row.type === 'step:start' && typeof row.payload.title === 'string')
    state.title = row.payload.title;
  if (row.type === 'step:done' && typeof row.payload.ms === 'number') state.ms += row.payload.ms;
  if (row.type === 'agent:turn') {
    const input = number(row.payload.input);
    const output = number(row.payload.output);
    const cached = number(row.payload.cacheRead);
    const cacheWrite = number(row.payload.cacheWrite);
    state.turns += 1;
    state.input += input;
    state.output += output;
    state.cached += cached;
    state.cacheWrite += cacheWrite;
    state.reasoning += number(row.payload.reasoning);
    state.total += number(row.payload.totalTokens);
  }
  if (row.type === 'agent:tool' && row.payload.phase === 'completed') {
    state.tools += 1;
    state.toolMs += number(row.payload.durationMs);
  }
}

function number(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

const total = steps.values().reduce((sum, step) => sum + step.ms, 0);
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const share = (ms: number) => (total === 0 ? '—' : `${((ms / total) * 100).toFixed(0)}%`);

console.log(
  `${id}  ${String(run.project)}  ${String(run.status)}  ${seconds(number(run.duration_ms))}`,
);
console.log(
  `${'步骤'.padEnd(16)} ${'耗时'.padStart(8)} ${'占比'.padStart(5)} ${'轮次'.padStart(4)} ${'输入'.padStart(8)} ${'输出'.padStart(7)} ${'缓存读'.padStart(9)} ${'缓存写'.padStart(8)} ${'推理'.padStart(8)} ${'总计'.padStart(10)} ${'工具'.padStart(8)}`,
);
for (const step of steps.values())
  console.log(
    `${step.title.padEnd(16)} ${seconds(step.ms).padStart(8)} ${share(step.ms).padStart(5)} ${String(step.turns).padStart(4)} ${String(step.input).padStart(8)} ${String(step.output).padStart(7)} ${String(step.cached).padStart(9)} ${String(step.cacheWrite).padStart(8)} ${String(step.reasoning).padStart(8)} ${String(step.total).padStart(10)} ${seconds(step.toolMs).padStart(8)}`,
  );
const totals = [...steps.values()].reduce(
  (sum, step) => ({
    turns: sum.turns + step.turns,
    input: sum.input + step.input,
    output: sum.output + step.output,
    cached: sum.cached + step.cached,
    cacheWrite: sum.cacheWrite + step.cacheWrite,
    reasoning: sum.reasoning + step.reasoning,
    total: sum.total + step.total,
  }),
  { turns: 0, input: 0, output: 0, cached: 0, cacheWrite: 0, reasoning: 0, total: 0 },
);
console.log(
  `${'合计'.padEnd(16)} ${''.padStart(8)} ${''.padStart(5)} ${String(totals.turns).padStart(4)} ${String(totals.input).padStart(8)} ${String(totals.output).padStart(7)} ${String(totals.cached).padStart(9)} ${String(totals.cacheWrite).padStart(8)} ${String(totals.reasoning).padStart(8)} ${String(totals.total).padStart(10)}`,
);

console.log('');
for (const [phase, ids] of PHASES) {
  const ms = ids.reduce((sum, step) => sum + (steps.get(step)?.ms ?? 0), 0);
  if (ms > 0) console.log(`${phase.padEnd(6)} ${seconds(ms).padStart(8)} ${share(ms).padStart(5)}`);
}
