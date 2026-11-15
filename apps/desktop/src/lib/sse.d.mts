export function createSseDecoder<T = unknown>(
  onEvent: (event: T) => void,
): { push(text: string, end?: boolean): void };
