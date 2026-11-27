import type { RenderingEvent } from '@rendering/backend/contracts';
import { describe, expect, it } from 'vitest';
import { activityFromEvents } from '../src/lib/run-activity';

describe('activityFromEvents', () => {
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
