import { decodeText } from './decode';

const decode = (...bytes: number[]) => decodeText(new Uint8Array(bytes).buffer);

describe('decodeText', () => {
  it('reads UTF-8, with and without a byte order mark', () => {
    expect(decode(0x42, 0xc3, 0xa4, 0x72)).toBe('Bär');
    expect(decode(0xef, 0xbb, 0xbf, 0xc3, 0xa4)).toBe('ä');
  });

  it('falls back to Windows-1252 when the bytes are not UTF-8', () => {
    expect(decode(0x42, 0xe4, 0x72, 0x20, 0x80)).toBe('Bär €');
  });

  it('reads UTF-16 by its byte order mark', () => {
    expect(decode(0xff, 0xfe, 0xe4, 0x00)).toBe('ä');
    expect(decode(0xfe, 0xff, 0x00, 0xe4)).toBe('ä');
  });

  it('reads empty and very short files', () => {
    expect(decode()).toBe('');
    expect(decode(0x61)).toBe('a');
  });
});
