import { afterEach, describe, expect, it, vi } from 'bun:test';

vi.mock('../src/i18n', () => ({ default: { t: (key: string) => key } }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

function sse(body: string) {
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
}

const live =
  'id: 0\ndata: {"type":"run:id","id":"test-run"}\n\nid: 1\ndata: {"type":"step:start","step":"discover"}\n\n';

describe('event stream reconnect', () => {
  it('replays a dropped stream from its last cursor and drops the frame it already applied', async () => {
    vi.useFakeTimers();
    const calls: { path: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      if (path === '/api/session') return Response.json({ token: 'test-session-token' });
      if (path === '/api/runs') return sse(live);
      if (path === '/api/runs/test-run/events')
        return sse(
          'id: 1\ndata: {"type":"step:start","step":"discover"}\n\nid: 2\ndata: {"type":"run:done","ms":10,"files":[]}\n\n',
        );
      return Response.json({ error: 'unexpected' }, { status: 500 });
    });
    const { stream } = await import('../src/api');
    const onEvent = vi.fn();
    const running = stream('设计页面', 'demo', new AbortController().signal, onEvent);
    await vi.advanceTimersByTimeAsync(500);
    await running;
    const replay = calls.find((call) => call.path === '/api/runs/test-run/events');
    const headers = new Headers(replay?.init?.headers);
    expect(headers.get('Last-Event-ID')).toBe('1');
    expect(headers.get('Authorization')).toBe('Bearer test-session-token');
    expect(onEvent.mock.calls.map(([event]) => event.type)).toEqual([
      'run:id',
      'step:start',
      'run:done',
    ]);
  });

  it('keeps retrying a replay the service could not serve, then stops and leaves settling to the caller', async () => {
    vi.useFakeTimers();
    const calls: { path: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      if (path === '/api/session') return Response.json({ token: 'test-session-token' });
      if (path === '/api/runs') return sse(live);
      return Response.json({ error: 'starting' }, { status: 503 });
    });
    const { stream } = await import('../src/api');
    const running = stream('设计页面', 'demo', new AbortController().signal, vi.fn());
    await vi.advanceTimersByTimeAsync(31_000);
    await running;
    const attempts = calls.filter((call) => call.path === '/api/runs/test-run/events');
    expect(attempts.length).toBeGreaterThan(1);
    expect(attempts.length).toBeLessThanOrEqual(6);
  });

  it('stops reconnecting once the caller aborts', async () => {
    vi.useFakeTimers();
    const calls: { path: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      calls.push({ path, init });
      if (path === '/api/session') return Response.json({ token: 'test-session-token' });
      if (path === '/api/runs') return sse(live);
      return sse('id: 2\ndata: {"type":"run:done","ms":10,"files":[]}\n\n');
    });
    const { stream } = await import('../src/api');
    const controller = new AbortController();
    const onEvent = vi.fn();
    const running = stream('设计页面', 'demo', controller.signal, onEvent);
    await vi.advanceTimersByTimeAsync(0);
    expect(onEvent.mock.calls.map(([event]) => event.type)).toEqual(['run:id', 'step:start']);
    controller.abort();
    await vi.advanceTimersByTimeAsync(31_000);
    await running;
    expect(calls.filter((call) => call.path === '/api/runs/test-run/events')).toHaveLength(0);
  });

  it('does not reconnect after the result frame', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (path: string) => {
      calls.push(path);
      if (path === '/api/session') return Response.json({ token: 'test-session-token' });
      if (path === '/api/runs')
        return sse(
          'id: 0\ndata: {"type":"run:id","id":"test-run"}\n\nid: 1\ndata: {"type":"result","id":"test-run","files":[]}\n\n',
        );
      return sse('');
    });
    const { stream } = await import('../src/api');
    await stream('设计页面', 'demo', new AbortController().signal, vi.fn());
    expect(calls.some((path) => path.endsWith('/events'))).toBe(false);
  });

  it('does not reconnect before the service named the run', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (path: string) => {
      calls.push(path);
      if (path === '/api/session') return Response.json({ token: 'test-session-token' });
      if (path === '/api/runs')
        return sse('id: 1\ndata: {"type":"step:start","step":"discover"}\n\n');
      return sse('');
    });
    const { stream } = await import('../src/api');
    await stream('设计页面', 'demo', new AbortController().signal, vi.fn());
    expect(calls.some((path) => path.endsWith('/events'))).toBe(false);
  });
});
