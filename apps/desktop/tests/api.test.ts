import { afterEach, describe, expect, it, vi } from 'vitest';
import { stream } from '../src/api';

/**
 * The run stream is the one write the client keeps open instead of awaiting, so it builds its own
 * request. It must still carry the token the server requires for writes.
 */
describe('run stream request', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('carries the session token the server issued for writes', async () => {
    const calls: { url: string; init: RequestInit & { headers: Record<string, string> } }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init: init as RequestInit & { headers: Record<string, string> } });
        if (url === '/api/session') return Response.json({ token: 'issued-token' });
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: {"type":"run:id","id":"r1"}\n\n'));
            controller.close();
          },
        });
        return new Response(body, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      }),
    );

    const events: unknown[] = [];
    await stream('需求', 'default', new AbortController().signal, (event) => events.push(event));

    const post = calls.find((call) => call.url === '/api/runs');
    expect(post?.init.method).toBe('POST');
    expect(post?.init.headers.Authorization).toBe('Bearer issued-token');
    expect(post?.init.headers['Content-Type']).toBe('application/json');
    expect(events).toEqual([{ type: 'run:id', id: 'r1' }]);
  });
});
