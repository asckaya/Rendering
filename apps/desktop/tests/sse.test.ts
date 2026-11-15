import { describe, expect, it } from 'vitest';
import { createSseDecoder } from '../src/lib/sse.mjs';

describe('SSE chunking', () => {
  it('any character boundary decodes the same events, including CRLF, comments and multi-line data', () => {
    const input =
      ': ping\r\ndata: {"type":\r\ndata: "run:id","id":"a"}\r\n\r\ndata: {"type":"run:done","files":[]}\n\n';
    for (let at = 0; at <= input.length; at++) {
      const events: unknown[] = [];
      const decoder = createSseDecoder((event: unknown) => events.push(event));
      decoder.push(input.slice(0, at));
      decoder.push(input.slice(at), true);
      expect(events).toEqual([
        { type: 'run:id', id: 'a' },
        { type: 'run:done', files: [] },
      ]);
    }
  });
  it('a malformed payload fails explicitly', () => {
    const decoder = createSseDecoder(() => {});
    expect(() => decoder.push('data: broken\n\n')).toThrow();
  });
});
