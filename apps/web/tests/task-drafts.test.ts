import { describe, expect, it } from 'bun:test';
import { acknowledgeDraft, rejectDraft } from '../src/lib/task-drafts';

describe('task drafts during submit', () => {
  it('consumes the explicit new-conversation flag once so subsequent turns keep memory', () => {
    const next = acknowledgeDraft(
      {
        source: {
          text: '新会话',
          options: { conversation: 'new', parentRunId: 'old', themeMode: 'light' },
        },
        pending: {
          text: '',
          options: { conversation: 'new', parentRunId: 'old', themeMode: 'light' },
        },
      },
      'source',
      'pending',
      'actual',
      '新会话',
    );
    expect(next.actual?.options).toEqual({ themeMode: 'light' });
  });
  it('sent region comments are not carried twice into the next round, while new ones typed during submit survive', () => {
    const feedback = {
      sourceRunId: 'source',
      scope: 'run' as const,
      file: 'page.html',
      uiId: 'hero',
      comment: '压低标题',
    };
    const later = { ...feedback, uiId: 'footer', comment: '增加间距' };
    const next = acknowledgeDraft(
      {
        source: { text: '已发送', options: { feedback: [feedback], themeMode: 'dark' } },
        pending: { text: '下一轮', options: { feedback: [feedback, later], themeMode: 'dark' } },
      },
      'source',
      'pending',
      'actual',
      '已发送',
    );
    expect(next.source?.options).toEqual({ themeMode: 'dark' });
    expect(next.actual?.options).toEqual({ feedback: [later], themeMode: 'dark' });
  });
  it('confirming a run id keeps next-round text and the options of this round', () => {
    const options = { instructions: ['保持简洁'] };
    const next = acknowledgeDraft(
      {
        source: { text: '已发送', options },
        pending: { text: '下一轮想法', options },
      },
      'source',
      'pending',
      'actual',
      '已发送',
    );
    expect(next.source?.text).toBe('');
    expect(next.actual).toEqual({ text: '下一轮想法', options });
    expect(next.pending).toBeUndefined();
  });
  it('switching tasks keeps new drafts that an earlier receipt must not clear', () => {
    const next = acknowledgeDraft(
      { source: { text: '后来修改的需求', options: {} }, pending: { text: '', options: {} } },
      'source',
      'pending',
      'actual',
      '已发送',
    );
    expect(next.source?.text).toBe('后来修改的需求');
  });
  it('a failed submit returns the whole input and removes temporary drafts', () => {
    const next = rejectDraft(
      {
        source: { text: '原需求', options: {} },
        pending: { text: '补充想法', options: { themeMode: 'dark' } },
      },
      'source',
      'pending',
    );
    expect(next.source).toEqual({ text: '原需求\n\n补充想法', options: { themeMode: 'dark' } });
    expect(next.pending).toBeUndefined();
  });
});
