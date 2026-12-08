import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const FORMAT_VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const MAX_SORT_KEY_LENGTH = 256;

function deriveKey(secret: string): Buffer {
  return Buffer.from(hkdfSync('sha256', secret, 'apihub-cursor', 'aes-256-gcm:v1', 32));
}

/**
 * Kursor opak ADR-007. Isinya kunci urut sumber terakhir, dienkripsi terautentikasi (AES-256-GCM)
 * dan diikat ke client serta operasi lewat AAD: kursor yang diubah, dipalsukan, atau dipakai client
 * lain ditolak. Enkripsi (bukan sekadar HMAC) mencegah identifier alami sumber terbaca konsumen
 * (ADR-008). Kunci sebelumnya tetap diterima selama rotasi.
 */
export class CursorCodec {
  private readonly current: Buffer;
  private readonly accepted: readonly Buffer[];

  constructor(secret: string, previousSecret?: string) {
    this.current = deriveKey(secret);
    this.accepted = previousSecret ? [this.current, deriveKey(previousSecret)] : [this.current];
  }

  encode(sortKey: string, binding: string): string {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.current, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(binding, 'utf8'));
    const plaintext = Buffer.from(JSON.stringify({ v: FORMAT_VERSION, k: sortKey }), 'utf8');
    const sealed = Buffer.concat([iv, cipher.update(plaintext), cipher.final()]);
    return `${sealed.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}`;
  }

  /** Kunci urut, atau `null` bila kursor tidak sah untuk binding ini. */
  decode(cursor: string, binding: string): string | null {
    const [body, tagText, extra] = cursor.split('.');
    if (body === undefined || tagText === undefined || extra !== undefined) return null;
    const sealed = Buffer.from(body, 'base64url');
    const tag = Buffer.from(tagText, 'base64url');
    if (sealed.length <= IV_BYTES || tag.length !== TAG_BYTES) return null;
    for (const key of this.accepted) {
      const plaintext = this.open(key, sealed, tag, binding);
      if (plaintext !== null) return this.sortKeyOf(plaintext);
    }
    return null;
  }

  private open(key: Buffer, sealed: Buffer, tag: Buffer, binding: string): string | null {
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, IV_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(binding, 'utf8'));
    decipher.setAuthTag(tag);
    try {
      return Buffer.concat([decipher.update(sealed.subarray(IV_BYTES)), decipher.final()]).toString(
        'utf8',
      );
    } catch {
      // Tag tidak cocok: kursor diubah, kunci lain, atau binding lain. Dicoba dengan kunci berikutnya.
      return null;
    }
  }

  private sortKeyOf(plaintext: string): string | null {
    let parsed: unknown;
    try {
      parsed = JSON.parse(plaintext);
    } catch {
      return null;
    }
    if (typeof parsed !== 'object' || parsed === null) return null;
    const { v, k } = parsed as { v?: unknown; k?: unknown };
    if (
      v !== FORMAT_VERSION ||
      typeof k !== 'string' ||
      k.length === 0 ||
      k.length > MAX_SORT_KEY_LENGTH
    ) {
      return null;
    }
    return k;
  }
}
