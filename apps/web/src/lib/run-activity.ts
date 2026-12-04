import type { RenderingEvent } from '../types';

type ActivityTool = Omit<
  Extract<RenderingEvent, { type: 'agent:tool' }>,
  'type' | 'step' | 'attempt'
>;

interface Activity {
  id: string;
  step: string;
  title: string;
  text: string;
  tools: ActivityTool[];
  terminal?: Extract<RenderingEvent, { type: 'step:done' | 'step:fail' | 'step:skip' }>;
}

/** Steps may restart or run in parallel; only events since each start belong to that attempt. */
export function activityFromEvents(events: readonly RenderingEvent[]) {
  const activities: Activity[] = [];
  const current = new Map<string, Activity>();
  const titles = new Map(
    events.flatMap((event) =>
      event.type === 'run:plan' ? event.nodes.map((node) => [node.id, node.title] as const) : [],
    ),
  );
  for (const [index, event] of events.entries()) {
    if (event.type === 'step:start') {
      const activity: Activity = {
        id: `${event.step}-${index}`,
        step: event.step,
        title: event.title,
        text: '',
        tools: [],
      };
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
        const skipped: Activity = {
          id: `${event.step}-${index}`,
          step: event.step,
          title: event.title ?? titles.get(event.step) ?? event.step,
          text: '',
          tools: [],
          terminal: event,
        };
        activities.push(skipped);
        current.set(event.step, skipped);
      }
    } else if ('step' in event) {
      const activity = current.get(event.step);
      if (!activity) continue;
      if (event.type === 'agent:delta') activity.text += event.text;
      else if (event.type === 'agent:tool') {
        const { type: _type, step: _step, attempt: _attempt, ...tool } = event;
        const index =
          event.callId === undefined
            ? -1
            : activity.tools.findIndex((tool) => tool.callId === event.callId);
        if (index < 0) activity.tools.push(tool);
        else activity.tools[index] = tool;
      } else if (event.type === 'step:done' || event.type === 'step:fail')
        activity.terminal = event;
    }
  }
  return activities;
}
