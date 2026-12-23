import { addRunUsage } from '@rendering/backend/usage';
import type { RenderingEvent, RunUsage } from '../types';

type ActivityTool = Omit<
  Extract<RenderingEvent, { type: 'agent:tool' }>,
  'type' | 'step' | 'attempt'
>;
type ActivityTurn = Extract<RenderingEvent, { type: 'agent:turn' }>;

export interface ActivityRound {
  id: string;
  thinking: string;
  text: string;
  tools: ActivityTool[];
  turn?: ActivityTurn;
  retry?: Extract<RenderingEvent, { type: 'agent:retry' }>;
  compaction?: Extract<RenderingEvent, { type: 'agent:compaction' }>;
}

interface Activity {
  id: string;
  step: string;
  title: string;
  text: string;
  tools: ActivityTool[];
  rounds: ActivityRound[];
  usage: RunUsage;
  terminal?: Extract<RenderingEvent, { type: 'step:done' | 'step:fail' | 'step:skip' }>;
}

function emptyRunUsage(): RunUsage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cacheWrite1h: 0,
    reasoning: 0,
    imageOutput: 0,
    totalTokens: 0,
    calls: 0,
  };
}

/** Run-level token totals over every recorded model call in the event stream. */
export function runUsageFromEvents(events: readonly RenderingEvent[]): RunUsage {
  let usage: RunUsage | undefined;
  for (const event of events) {
    if (event.type === 'agent:turn') usage = addRunUsage(usage, event);
  }
  return usage ?? emptyRunUsage();
}

function mergeTool(tools: ActivityTool[], tool: ActivityTool) {
  const index =
    tool.callId === undefined ? -1 : tools.findIndex((entry) => entry.callId === tool.callId);
  if (index < 0) tools.push(tool);
  else tools[index] = { ...tools[index], ...tool };
}

/** Steps may restart or run in parallel; only events since each start belong to that attempt. */
export function activityFromEvents(events: readonly RenderingEvent[]) {
  const activities: Activity[] = [];
  const current = new Map<string, Activity>();
  const activeRound = new Map<Activity, ActivityRound>();
  const titles = new Map(
    events.flatMap((event) =>
      event.type === 'run:plan' ? event.nodes.map((node) => [node.id, node.title] as const) : [],
    ),
  );
  function roundFor(activity: Activity, fresh: boolean): ActivityRound {
    const existing = activeRound.get(activity);
    if (existing !== undefined && (!fresh || existing.turn === undefined)) return existing;
    const round: ActivityRound = {
      id: `${activity.id}-round-${activity.rounds.length + 1}`,
      thinking: '',
      text: '',
      tools: [],
    };
    activity.rounds.push(round);
    activeRound.set(activity, round);
    return round;
  }
  function emptyActivity(id: string, step: string, title: string): Activity {
    return {
      id,
      step,
      title,
      text: '',
      tools: [],
      rounds: [],
      usage: emptyRunUsage(),
    };
  }
  for (const [index, event] of events.entries()) {
    if (event.type === 'step:start') {
      const activity = emptyActivity(`${event.step}-${index}`, event.step, event.title);
      activities.push(activity);
      current.set(event.step, activity);
    } else if (event.type === 'step:skip') {
      // A skipped step never starts: without its own row the work it refused to do disappears
      // from the record, and the run looks like it produced everything. A step that already
      // started (optional failure) keeps its transcript and just ends as skipped.
      const started = current.get(event.step);
      if (started !== undefined && started.terminal === undefined) {
        started.terminal = event;
      } else {
        const skipped = emptyActivity(
          `${event.step}-${index}`,
          event.step,
          event.title ?? titles.get(event.step) ?? event.step,
        );
        skipped.terminal = event;
        activities.push(skipped);
        current.set(event.step, skipped);
      }
    } else if ('step' in event) {
      const activity = current.get(event.step);
      if (!activity) continue;
      if (event.type === 'agent:delta') {
        activity.text += event.text;
        roundFor(activity, true).text += event.text;
      } else if (event.type === 'agent:thinking') {
        roundFor(activity, true).thinking += event.text;
      } else if (event.type === 'agent:turn') {
        const round = roundFor(activity, true);
        round.turn = event;
        if (event.thinking !== undefined) round.thinking = event.thinking;
        if (event.text !== undefined) round.text = event.text;
        activity.usage = addRunUsage(activity.usage, event);
      } else if (event.type === 'agent:retry') {
        const round = activeRound.get(activity);
        if (round?.turn?.stopReason === 'error') round.retry = event;
      } else if (event.type === 'agent:compaction') {
        const round = activeRound.get(activity);
        if (round) round.compaction = event;
      } else if (event.type === 'agent:tool') {
        const { type: _type, step: _step, attempt: _attempt, ...tool } = event;
        const round = activeRound.get(activity);
        if (round !== undefined) mergeTool(round.tools, tool);
        mergeTool(activity.tools, tool);
      } else if (event.type === 'step:done' || event.type === 'step:fail')
        activity.terminal = event;
    }
  }
  return activities;
}
