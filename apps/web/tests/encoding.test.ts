import { describe, expect, it } from 'bun:test';
import { encodeBase64 } from '../src/lib/encoding';

describe('binary upload encoding', () => {
  it('encodes empty, UTF-8 and multi-chunk payloads without overflowing', () => {
    expect(encodeBase64(new Uint8Array())).toBe('');
    const text = new TextEncoder().encode('设计规范 A12');
    expect(encodeBase64(text)).toBe(Buffer.from(text).toString('base64'));
    const large = new Uint8Array(100_000);
    for (let index = 0; index < large.length; index += 1) large[index] = index % 251;
    expect(encodeBase64(large)).toBe(Buffer.from(large).toString('base64'));
  });
});
