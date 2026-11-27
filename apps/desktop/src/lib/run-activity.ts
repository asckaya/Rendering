import type { RenderingEvent } from '../types';

interface Activity {
  id: string;
  step: string;
  title: string;
  text: string;
  tools: string[];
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
    } else if ('step' in event) {
      let activity = current.get(event.step);
      if (!activity && event.type === 'step:skip') {
        activity = {
          id: `${event.step}-${index}`,
          step: event.step,
          title: titles.get(event.step) ?? event.step,
          text: '',
          tools: [],
        };
        activities.push(activity);
        current.set(event.step, activity);
      }
      if (!activity) continue;
      if (event.type === 'agent:delta') activity.text += event.text;
      else if (event.type === 'agent:tool') activity.tools.push(event.name);
      else if (
        event.type === 'step:done' ||
        event.type === 'step:fail' ||
        event.type === 'step:skip'
      )
        activity.terminal = event;
    }
  }
  return activities;
}
