import { describe, expect, it } from 'bun:test';
import { createSseDecoder } from '../src/lib/sse';

function decode(input: string, split = input.length) {
  const events: unknown[] = [];
  const decoder = createSseDecoder((event: unknown) => events.push(event));
  decoder.push(input.slice(0, split));
  decoder.push(input.slice(split), true);
  return { events, decoder };
}

describe('SSE decoding', () => {
  it('any character boundary decodes the same events, including CRLF, comments and multi-line data', () => {
    const input =
      ': ping\r\nid: 0\r\ndata: {"type":\r\ndata: "run:id","id":"a"}\r\n\r\nid: 1\ndata: {"type":"run:done","files":[]}\n\n';
    for (let at = 0; at <= input.length; at++) {
      expect(decode(input, at).events).toEqual([
        { type: 'run:id', id: 'a' },
        { type: 'run:done', files: [] },
      ]);
    }
  });
  it('tracks the id of the last applied event', () => {
    const { decoder } = decode(
      'id: 4\ndata: {"type":"run:id","id":"a"}\n\nid: 17\ndata: {"type":"run:done","files":[]}\n\n',
    );
    expect(decoder.lastEventId()).toBe('17');
  });
  it('does not apply a replayed frame twice', () => {
    const { events } = decode(
      'id: 9\ndata: {"type":"run:id","id":"a"}\n\nid: 9\ndata: {"type":"run:id","id":"a"}\n\nid: 10\ndata: {"type":"run:done","files":[]}\n\n',
    );
    expect(events).toEqual([
      { type: 'run:id', id: 'a' },
      { type: 'run:done', files: [] },
    ]);
  });
  it('skips malformed JSON and payloads without a type while the stream continues', () => {
    const { events, decoder } = decode(
      'id: 1\ndata: broken\n\nid: 2\ndata: {"files":[]}\n\nid: 3\ndata: {"type":"run:done","files":[]}\n\n',
    );
    expect(events).toEqual([{ type: 'run:done', files: [] }]);
    expect(decoder.lastEventId()).toBe('3');
  });
  it('dispatches a final frame that the connection ended without terminating', () => {
    const { events } = decode('id: 2\ndata: {"type":"run:id","id":"a"}');
    expect(events).toEqual([{ type: 'run:id', id: 'a' }]);
  });
});
