import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ConfigError, REQUEST_ID_PATTERN, loadConfig, resolveRequestId } from '../src/index.js';

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535),
  REDIS_PASSWORD: z.string().min(8),
  LOG_LEVEL: z.enum(['info', 'debug']).default('info'),
});

describe('loadConfig', () => {
  it('memvalidasi dan mengonversi nilai environment', () => {
    expect(loadConfig(schema, { PORT: '18084', REDIS_PASSWORD: 'rahasia-panjang' })).toEqual({
      PORT: 18084,
      REDIS_PASSWORD: 'rahasia-panjang',
      LOG_LEVEL: 'info',
    });
  });

  it('mengutamakan berkas Docker secret *_FILE', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apihub-config-'));
    const file = join(dir, 'redis_password');
    writeFileSync(file, 'dari-berkas-secret\n');
    expect(
      loadConfig(schema, { PORT: '1', REDIS_PASSWORD: 'dari-env-xx', REDIS_PASSWORD_FILE: file })
        .REDIS_PASSWORD,
    ).toBe('dari-berkas-secret');
  });

  it('menyebut nama kunci tanpa membocorkan nilainya', () => {
    try {
      loadConfig(schema, { PORT: 'abc', REDIS_PASSWORD: 'pendek' });
      expect.unreachable('harus gagal');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const message = (error as Error).message;
      expect(message).toContain('PORT');
      expect(message).toContain('REDIS_PASSWORD');
      expect(message).not.toContain('pendek');
    }
  });

  it('string kosong dari Compose dianggap tidak diisi', () => {
    const optional = schema.extend({ PREVIOUS_KEY: z.string().min(32).optional() });
    expect(
      loadConfig(optional, { PORT: '1', REDIS_PASSWORD: 'rahasia-panjang', PREVIOUS_KEY: '' })
        .PREVIOUS_KEY,
    ).toBe(undefined);
    expect(() => loadConfig(schema, { PORT: '1', REDIS_PASSWORD: '' })).toThrow(/REDIS_PASSWORD/);
  });

  it('melaporkan berkas secret yang tidak ada', () => {
    expect(() =>
      loadConfig(schema, { PORT: '1', REDIS_PASSWORD_FILE: join(tmpdir(), 'tidak-ada-apihub') }),
    ).toThrow(ConfigError);
  });
});

describe('resolveRequestId', () => {
  it('menerima ID sah dan mengganti yang tidak sah', () => {
    expect(resolveRequestId('abc.DEF_123-xyz')).toBe('abc.DEF_123-xyz');
    expect(resolveRequestId(['req-12345678'])).toBe('req-12345678');
    expect(resolveRequestId('ada spasi di sini')).toMatch(REQUEST_ID_PATTERN);
    expect(resolveRequestId('x'.repeat(129))).not.toBe('x'.repeat(129));
    expect(resolveRequestId(undefined)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
  });
});
