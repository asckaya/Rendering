import { createParser } from 'eventsource-parser';

/**
 * Incremental SSE decoding.
 *
 * The server frames one JSON event per `data:` block and gives persisted events a monotonic
 * `id:` cursor. Framing belongs to `eventsource-parser`, which buffers a chunk split at any
 * byte, including between the halves of a CRLF pair. This module owns the two client rules on
 * top of it: an event without a known `type` is skipped instead of ending the stream, and the
 * cursor of the last applied event is kept so a reconnect can replay from it.
 */
export interface SseDecoder {
  push(text: string, end?: boolean): void;
  /** The cursor to send as `Last-Event-ID` when this stream is opened again. */
  lastEventId(): string | undefined;
}

export function createSseDecoder<T>(onEvent: (event: T) => void): SseDecoder {
  let lastEventId: string | undefined;
  const parser = createParser({
    onEvent(message) {
      // A replay starts at or just after the stored cursor; a frame we already applied carries
      // the same id and must not reach the caller twice.
      if (message.id !== undefined && message.id === lastEventId) return;
      const event = parseEvent(message.data);
      if (event === undefined) return;
      if (message.id !== undefined) lastEventId = message.id;
      onEvent(event as T);
    },
  });
  return {
    push(text: string, end = false) {
      parser.feed(text);
      // A cancelled or dropped connection can stop mid-frame. Closing the frame and its block
      // dispatches the event that the stream had already delivered.
      if (end) parser.feed('\n\n');
    },
    lastEventId: () => lastEventId,
  };
}

function parseEvent(data: string): { type: string } | undefined {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return undefined;
  }
  return isRunEvent(value) ? value : undefined;
}

function isRunEvent(value: unknown): value is { type: string } {
  return (
    typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string'
  );
}
