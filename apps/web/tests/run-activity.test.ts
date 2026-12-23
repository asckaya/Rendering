import { describe, expect, it } from 'bun:test';
import type { RenderingEvent, TokenUsage } from '@rendering/backend/contracts';
import { activityFromEvents, runUsageFromEvents } from '../src/lib/run-activity';

describe('activityFromEvents', () => {
  it('pairs parallel tool starts and outcomes by call id without double counting', () => {
    const activities = activityFromEvents([
      { type: 'step:start', step: 'implement', title: '生成页面' },
      {
        type: 'agent:tool',
        step: 'implement',
        name: 'bash',
        callId: 'a',
        phase: 'started',
        startedAt: 1000,
        target: 'find . -name brief.md',
      },
      {
        type: 'agent:tool',
        step: 'implement',
        name: 'read',
        callId: 'b',
        phase: 'started',
        startedAt: 1100,
        target: 'brief.md',
      },
      {
        type: 'agent:tool',
        step: 'implement',
        name: 'read',
        callId: 'b',
        phase: 'completed',
        ok: true,
        durationMs: 50,
      },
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
      { type: 'step:skip', step: 'unknown', reason: '用户取消' },
    ]);

    expect(activities[0]?.title).toBe('unknown');
  });
});

describe('agent:turn token usage', () => {
  const turn = (
    step: string,
    usage: Partial<TokenUsage> & { thinking?: string; text?: string; stopReason?: string } = {},
  ): RenderingEvent => ({
    type: 'agent:turn',
    step,
    stopReason: 'end_turn',
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    cacheWrite1h: 0,
    reasoning: 0,
    imageOutput: 0,
    totalTokens: 0,
    ...usage,
  });

  it('attaches a retry to the failed call without counting scheduling as another call', () => {
    const [activity] = activityFromEvents([
      { type: 'step:start', step: 'implement', title: '实现' },
      turn('implement', { stopReason: 'error' }),
      { type: 'agent:retry', step: 'implement', retry: 1, maxRetries: 5, delayMs: 2000 },
      turn('implement', { input: 4, output: 2, totalTokens: 6, stopReason: 'stop' }),
    ]);
    expect(activity?.rounds[0]?.retry).toMatchObject({ retry: 1, delayMs: 2000 });
    expect(activity?.rounds[1]?.retry).toBeUndefined();
    expect(activity?.usage.calls).toBe(2);
  });

  it('aggregates usage and calls per activity', () => {
    const events: RenderingEvent[] = [
      { type: 'step:start', step: 'implement', title: 'Implement' },
      turn('implement', {
        input: 100,
        output: 50,
        cacheRead: 10,
        cacheWrite: 5,
        cacheWrite1h: 2,
        reasoning: 20,
        imageOutput: 1,
        totalTokens: 165,
        cost: {
          input: 1,
          output: 2,
          cacheRead: 3,
          cacheWrite: 4,
          total: 10,
          providerReported: true,
        },
      }),
      turn('implement', {
        input: 40,
        output: 20,
        reasoning: 5,
        totalTokens: 60,
        cost: {
          input: 0.5,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          total: 1.5,
          providerReported: true,
        },
      }),
      { type: 'step:done', step: 'implement', ms: 1000 },
      { type: 'step:start', step: 'review', title: 'Review' },
      turn('review', { input: 10, output: 5, totalTokens: 15 }),
      { type: 'step:done', step: 'review', ms: 500 },
    ];

    const activities = activityFromEvents(events);

    expect(activities[0]?.usage).toEqual({
      input: 140,
      output: 70,
      cacheRead: 10,
      cacheWrite: 5,
      cacheWrite1h: 2,
      reasoning: 25,
      imageOutput: 1,
      totalTokens: 225,
      calls: 2,
      cost: {
        input: 1.5,
        output: 3,
        cacheRead: 3,
        cacheWrite: 4,
        total: 11.5,
        providerReported: true,
      },
    });
    expect(activities[1]?.usage).toEqual({
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      cacheWrite1h: 0,
      reasoning: 0,
      imageOutput: 0,
      totalTokens: 15,
      calls: 1,
    });
  });

  it('keeps aggregate cost only when every call reported one', () => {
    const activities = activityFromEvents([
      { type: 'step:start', step: 'implement', title: 'Implement' },
      turn('implement', {
        input: 10,
        totalTokens: 10,
        cost: {
          input: 1,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          total: 1,
          providerReported: true,
        },
      }),
      turn('implement', { input: 20, totalTokens: 20 }),
    ]);

    expect(activities[0]?.usage.calls).toBe(2);
    expect(activities[0]?.usage.totalTokens).toBe(30);
    expect(activities[0]?.usage.cost).toBeUndefined();
  });

  it('sums run-level usage from events and returns zeroes without turns', () => {
    const events: RenderingEvent[] = [
      { type: 'step:start', step: 'implement', title: 'Implement' },
      turn('implement', { input: 100, output: 50, cacheRead: 10, cacheWrite: 5, totalTokens: 165 }),
      { type: 'step:done', step: 'implement', ms: 1000 },
      { type: 'step:start', step: 'review', title: 'Review' },
      turn('review', { input: 10, output: 5, reasoning: 5, totalTokens: 20 }),
    ];

    expect(runUsageFromEvents(events)).toEqual({
      input: 110,
      output: 55,
      cacheRead: 10,
      cacheWrite: 5,
      cacheWrite1h: 0,
      reasoning: 5,
      imageOutput: 0,
      totalTokens: 185,
      calls: 2,
    });
    expect(runUsageFromEvents([{ type: 'run:start', workflow: 'default', input: 'hi' }])).toEqual({
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cacheWrite1h: 0,
      reasoning: 0,
      imageOutput: 0,
      totalTokens: 0,
      calls: 0,
    });
  });

  it('groups thinking, reply and tool calls into expandable rounds', () => {
    const activities = activityFromEvents([
      { type: 'step:start', step: 'implement', title: 'Implement' },
      { type: 'agent:thinking', step: 'implement', text: '草稿思考' },
      { type: 'agent:delta', step: 'implement', text: '草稿回复' },
      turn('implement', {
        input: 10,
        output: 2,
        totalTokens: 12,
        thinking: '完整思考',
        text: '完整回复',
      }),
      {
        type: 'agent:tool',
        step: 'implement',
        name: 'read',
        callId: 'c1',
        phase: 'started',
        startedAt: 100,
        target: 'a.txt',
        input: '{"path":"a.txt"}',
      },
      {
        type: 'agent:tool',
        step: 'implement',
        name: 'read',
        callId: 'c1',
        phase: 'completed',
        startedAt: 100,
        durationMs: 20,
        target: 'a.txt',
        ok: true,
        output: 'file contents',
      },
      { type: 'agent:thinking', step: 'implement', text: '第二轮思考' },
      turn('implement', {
        input: 3,
        output: 2,
        totalTokens: 5,
        stopReason: 'stop',
        text: '完成',
      }),
      { type: 'step:done', step: 'implement', ms: 1000 },
    ]);

    const rounds = activities[0]?.rounds ?? [];
    expect(rounds).toHaveLength(2);
    expect(rounds[0]).toMatchObject({
      thinking: '完整思考',
      text: '完整回复',
      tools: [
        {
          name: 'read',
          callId: 'c1',
          input: '{"path":"a.txt"}',
          output: 'file contents',
          ok: true,
          durationMs: 20,
        },
      ],
    });
    expect(rounds[1]).toMatchObject({ thinking: '第二轮思考', text: '完成', tools: [] });
    expect(rounds[1]?.turn?.stopReason).toBe('stop');
  });

  it('streams the current round before its turn event arrives', () => {
    const activities = activityFromEvents([
      { type: 'step:start', step: 'implement', title: 'Implement' },
      { type: 'agent:thinking', step: 'implement', text: '思考中' },
      { type: 'agent:delta', step: 'implement', text: '输出中' },
    ]);
    expect(activities[0]?.rounds).toHaveLength(1);
    expect(activities[0]?.rounds[0]).toMatchObject({ thinking: '思考中', text: '输出中' });
    expect(activities[0]?.rounds[0]?.turn).toBeUndefined();
  });
});
