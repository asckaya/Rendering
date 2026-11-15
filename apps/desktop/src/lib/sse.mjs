/** Incremental SSE decoding shared by the browser and Electron. */
export function createSseDecoder(onEvent) {
  let buffer = '';
  let data = [];
  function dispatch() {
    if (!data.length) return;
    const value = data.join('\n');
    data = [];
    const event = JSON.parse(value);
    if (!event || typeof event.type !== 'string') throw new Error('运行事件缺少 type 字段');
    onEvent(event);
  }
  function line(value) {
    if (!value) dispatch();
    else if (value.startsWith('data:')) data.push(value.slice(5).replace(/^ /, ''));
  }
  return {
    push(text, end = false) {
      buffer += text;
      while (true) {
        const match = /\r\n|\n|\r/.exec(buffer);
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
