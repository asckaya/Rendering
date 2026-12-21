import type { RenderingEvent } from '@rendering/backend/contracts';
import { describe, expect, it } from 'bun:test';
import { activityFromEvents } from '../src/lib/run-activity';

describe('activityFromEvents', () => {
  it('pairs parallel tool starts and outcomes by call id without double counting', () => {
    const activities = activityFromEvents([
      { type: 'step:start', step: 'implement', title: '生成页面' },
      { type: 'agent:tool', step: 'implement', name: 'bash', callId: 'a', phase: 'started', startedAt: 1000, target: 'find . -name brief.md' },
      { type: 'agent:tool', step: 'implement', name: 'read', callId: 'b', phase: 'started', startedAt: 1100, target: 'brief.md' },
      { type: 'agent:tool', step: 'implement', name: 'read', callId: 'b', phase: 'completed', ok: true, durationMs: 50 },
    ]);
    expect(activities[0]?.tools).toHaveLength(2);
    expect(activities[0]?.tools[0]).toMatchObject({ callId: 'a', phase: 'started' });
    expect(activities[0]?.tools[1]).toMatchObject({ callId: 'b', phase: 'completed', ok: true });
  });
  it('keeps a skipped step in the record with its reason', () => {
    const events: RenderingEvent[] = [
      {
        type: 'step:skip',
        step: 'ux',
        title: '结构：信息架构与流程',
        reason: '路由判定不需要这一阶段',
      },
      { type: 'step:start', step: 'ui', title: '视觉：细化到规格' },
      { type: 'step:done', step: 'ui', ms: 4200 },
    ];

    const activities = activityFromEvents(events);

    expect(activities.map((item) => item.title)).toEqual([
      '结构：信息架构与流程',
      '视觉：细化到规格',
    ]);
    expect(activities[0]?.terminal).toMatchObject({
      type: 'step:skip',
      reason: '路由判定不需要这一阶段',
    });
    expect(activities[1]?.terminal).toMatchObject({ type: 'step:done', ms: 4200 });
  });

  it('reports a skipped step without a title by its id', () => {
    const activities = activityFromEvents([
      { type: 'step:skip', step: 'legacy', reason: '用户取消' },
    ]);

    expect(activities[0]?.title).toBe('legacy');
  });
});
