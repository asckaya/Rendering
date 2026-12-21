import { describe, expect, it } from 'bun:test';
import { combineQuestionAnswers } from '../src/lib/question-answers';

describe('clarification answers', () => {
  const questions = [
    { id: 'features', type: 'multi', options: ['预算', '贷款'] },
    { id: 'details', type: 'text', options: [] },
  ];
  it('submits multiple choices and multiline additions without replacing either', () => {
    expect(
      combineQuestionAnswers(
        questions,
        { features: '预算\n贷款', details: '保留历史记录' },
        { features: '现金流预测\n按部门汇总' },
      ),
    ).toEqual({ features: '预算\n贷款\n现金流预测\n按部门汇总', details: '保留历史记录' });
  });
  it('accepts a custom-only answer, and keeps it after changing selected choices', () => {
    const additions = { features: '机票成本测算' };
    expect(combineQuestionAnswers(questions, {}, additions).features).toBe('机票成本测算');
    expect(combineQuestionAnswers(questions, { features: '预算' }, additions).features).toBe(
      '预算\n机票成本测算',
    );
  });
});
