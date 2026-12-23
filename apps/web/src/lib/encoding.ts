/**
 * Base64 for binary upload bodies. `String.fromCharCode(...bytes)` overflows the call stack on
 * large files, so bytes are converted in bounded chunks before `btoa`.
 */
export function encodeBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}
