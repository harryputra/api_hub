import { createHmac } from 'node:crypto';

const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const PSEUDONYM_LENGTH = 20;

/** Base32 RFC 4648 huruf kecil tanpa padding. */
export function base32(bytes: Uint8Array): string {
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 31];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) output += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  return output;
}

/**
 * Identifier publik ADR-008: awalan domain + HMAC-SHA256 kunci domain atas identifier alami,
 * dipotong 20 karakter base32 (100 bit). Stabil selama kunci tidak berganti.
 */
export class Pseudonymizer {
  constructor(
    private readonly prefix: string,
    private readonly key: string,
  ) {}

  pseudonym(naturalId: string): string {
    const digest = createHmac('sha256', this.key).update(naturalId, 'utf8').digest();
    return `${this.prefix}${base32(digest).slice(0, PSEUDONYM_LENGTH)}`;
  }
}
