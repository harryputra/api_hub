import { createCipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CursorCodec } from '../src/query/cursor.js';

const SECRET = 'uji-kunci-kursor-0123456789abcdefghijklmnop';
const OLD_SECRET = 'uji-kunci-kursor-lama-0123456789abcdefghij';
const BINDING = 'client-a:listPublications';

describe('CursorCodec (ADR-007)', () => {
  const codec = new CursorCodec(SECRET);

  it('bolak-balik dan sesuai pola kursor kontrak', () => {
    const cursor = codec.encode('P000123', BINDING);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(cursor.length).toBeLessThanOrEqual(512);
    expect(codec.decode(cursor, BINDING)).toBe('P000123');
  });

  it('tidak membocorkan kunci urut sumber', () => {
    const cursor = codec.encode('P000123', BINDING);
    const [body = ''] = cursor.split('.');
    expect(Buffer.from(body, 'base64url').toString('latin1')).not.toContain('P000123');
  });

  it('menolak kursor yang diubah, untuk client atau operasi lain, dan sampah', () => {
    const cursor = codec.encode('P000123', BINDING);
    const [body = '', tag = ''] = cursor.split('.');
    const flipped = Buffer.from(body, 'base64url');
    flipped[flipped.length - 1] = (flipped[flipped.length - 1] ?? 0) ^ 1;
    expect(codec.decode(`${flipped.toString('base64url')}.${tag}`, BINDING)).toBeNull();
    expect(codec.decode(cursor, 'client-b:listPublications')).toBeNull();
    expect(codec.decode(cursor, 'client-a:listLecturers')).toBeNull();
    expect(codec.decode('abc.def', BINDING)).toBeNull();
    expect(codec.decode('tanpa-titik', BINDING)).toBeNull();
    expect(codec.decode(`${body}.${tag}.extra`, BINDING)).toBeNull();
    expect(codec.decode(`${body}.${tag.slice(0, 10)}`, BINDING)).toBeNull();
  });

  it('menerima kursor dari kunci sebelumnya selama rotasi', () => {
    const old = new CursorCodec(OLD_SECRET).encode('P000777', BINDING);
    expect(new CursorCodec(SECRET, OLD_SECRET).decode(old, BINDING)).toBe('P000777');
    expect(new CursorCodec(SECRET).decode(old, BINDING)).toBeNull();
  });

  it('menolak isi yang terautentikasi tetapi formatnya salah', () => {
    const key = Buffer.from(hkdfSync('sha256', SECRET, 'apihub-cursor', 'aes-256-gcm:v1', 32));
    const seal = (plaintext: string): string => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
      cipher.setAAD(Buffer.from(BINDING));
      const body = Buffer.concat([iv, cipher.update(plaintext, 'utf8'), cipher.final()]);
      return `${body.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}`;
    };
    expect(codec.decode(seal('bukan json'), BINDING)).toBeNull();
    expect(codec.decode(seal('null'), BINDING)).toBeNull();
    expect(codec.decode(seal('{"v":2,"k":"P1"}'), BINDING)).toBeNull();
    expect(codec.decode(seal('{"v":1,"k":""}'), BINDING)).toBeNull();
    expect(codec.decode(seal('{"v":1,"k":"P1"}'), BINDING)).toBe('P1');
  });
});
