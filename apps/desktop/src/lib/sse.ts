/**
 * Incremental SSE decoding.
 *
 * Framing is ours because the run stream carries one JSON event per `data:` block and a chunk can
 * split anywhere, including between CRLF bytes. The event union itself belongs to the server: this
 * module frames and parses, and the assertion at `onEvent` marks the one point where JSON becomes
 * a typed event.
 */
export function createSseDecoder<T>(onEvent: (event: T) => void) {
  let buffer = '';
  let data: string[] = [];
  const dispatch = () => {
    if (data.length === 0) return;
    const value = data.join('\n');
    data = [];
    const event: unknown = JSON.parse(value);
    if (!isRunEvent(event)) throw new Error('运行事件缺少 type 字段');
    onEvent(event as T);
  };
  const line = (value: string) => {
    if (value.length === 0) dispatch();
    else if (value.startsWith('data:')) data.push(value.slice(5).replace(/^ /, ''));
  };
  return {
    push(text: string, end = false) {
      buffer += text;
      while (true) {
        const match = /\r\n|\n|\r/.exec(buffer);
        // A trailing CR may be the first half of a CRLF pair: wait for the next chunk.
        if (!match || (!end && match[0] === '\r' && match.index === buffer.length - 1)) break;
        line(buffer.slice(0, match.index));
        buffer = buffer.slice(match.index + match[0].length);
      }
      if (end) {
        if (buffer) line(buffer);
        buffer = '';
        dispatch();
      }
    },
  };
}

function isRunEvent(value: unknown): value is { type: string } {
  return (
    typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
  );
}
