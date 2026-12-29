const BYTE_ORDER_MARKS = [
  { encoding: 'utf-8', bytes: [0xef, 0xbb, 0xbf] },
  { encoding: 'utf-16le', bytes: [0xff, 0xfe] },
  { encoding: 'utf-16be', bytes: [0xfe, 0xff] },
];
/** What German and Austrian banks export when it is not UTF-8. */
const LEGACY_ENCODING = 'windows-1252';

/** Decodes a bank export: by its byte order mark, else as UTF-8 if valid, else as Windows-1252. */
export function decodeText(buffer: ArrayBuffer): string {
  const head = new Uint8Array(buffer, 0, Math.min(3, buffer.byteLength));
  const mark = BYTE_ORDER_MARKS.find(({ bytes }) => bytes.every((byte, i) => head[i] === byte));
  // TextDecoder drops the mark itself.
  if (mark) return new TextDecoder(mark.encoding).decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder(LEGACY_ENCODING).decode(buffer);
  }
}
