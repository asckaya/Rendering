import { afterEach, expect, it, vi } from 'bun:test';

vi.mock('../src/i18n', () => ({ default: { t: (key: string) => key } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('authenticates task submission with the session token and delivers streamed events', async () => {
  const calls: { path: string; init?: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    if (path === '/api/session') return Response.json({ token: 'test-session-token' });
    if (new Headers(init?.headers).get('Authorization') !== 'Bearer test-session-token') {
      return Response.json({ error: '需要令牌' }, { status: 401 });
    }
    return new Response('data: {"type":"run:id","id":"test-run"}\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  });
  const { stream, request } = await import('../src/api');
  const onEvent = vi.fn();
  await request('/health');
  await stream('设计页面', 'demo', new AbortController().signal, onEvent);
  expect(calls.filter((call) => call.path === '/api/session')).toHaveLength(1);
  const submission = calls.find((call) => call.path === '/api/runs');
  expect(submission?.init?.method).toBe('POST');
  expect(JSON.parse(String(submission?.init?.body))).toEqual({
    input: '设计页面',
    project: 'demo',
    options: {},
  });
  expect(onEvent).toHaveBeenCalledWith({ type: 'run:id', id: 'test-run' });
});
