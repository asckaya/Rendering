import { describe, expect, it } from 'bun:test';
import { activityFromEvents } from '../src/lib/run-activity';
import { cn } from '../src/lib/utils';

describe('studio class merging', () => {
  it('preserves semantic text colors alongside every typography role', () => {
    for (const role of ['micro', 'caption', 'label', 'body', 'section', 'title', 'display']) {
      expect(cn('text-foreground', `text-${role}`)).toBe(`text-foreground text-${role}`);
      expect(cn(`text-${role}`, 'text-danger')).toBe(`text-${role} text-danger`);
    }
  });
  it('replaces sizes and shadows without removing unrelated colors', () => {
    expect(cn('text-body text-muted', 'text-title')).toBe('text-muted text-title');
    expect(cn('shadow-card', 'shadow-composer')).toBe('shadow-composer');
  });
});

describe('collaboration activity', () => {
  it('keeps interleaved expert outputs and tool calls with their own activity', () => {
    const activities = activityFromEvents([
      { type: 'step:start', step: 'brand', title: 'Brand' },
      { type: 'step:start', step: 'review', title: 'Review' },
      { type: 'agent:delta', step: 'brand', text: 'Color ' },
      { type: 'agent:tool', step: 'review', name: 'browser' },
      { type: 'agent:delta', step: 'brand', text: 'system' },
      { type: 'step:done', step: 'review', ms: 240 },
    ]);
    expect(activities[0].text).toBe('Color system');
    expect(activities[0].terminal).toBeUndefined();
    expect(activities[1].tools).toEqual([{ name: 'browser' }]);
    expect(activities[1].terminal?.type).toBe('step:done');
  });
  it('separates restarted steps and never interprets transport or run failure as step completion', () => {
    const activities = activityFromEvents([
      { type: 'step:start', step: 'design', title: 'First attempt' },
      { type: 'agent:delta', step: 'design', text: 'First output' },
      { type: 'step:fail', step: 'design', error: 'Interrupted' },
      { type: 'step:start', step: 'design', title: 'Second attempt' },
      { type: 'agent:delta', step: 'design', text: 'Second output' },
      { type: 'run:fail', error: 'Connection lost' },
    ]);
    expect(activities).toHaveLength(2);
    expect(activities[0].text).toBe('First output');
    expect(activities[0].terminal?.type).toBe('step:fail');
    expect(activities[1].text).toBe('Second output');
    expect(activities[1].terminal).toBeUndefined();
    expect(activities[0].id).not.toBe(activities[1].id);
  });
});
