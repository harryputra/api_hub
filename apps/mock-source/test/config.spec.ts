import { describe, expect, it } from 'vitest';
import { mockSourceConfigSchema } from '../src/config.js';

const VENDOR_KEY = 'kunci-vendor-uji-0123456789';

function issuePaths(raw: Record<string, string>): string[] {
  const parsed = mockSourceConfigSchema.safeParse(raw);
  return parsed.success ? [] : parsed.error.issues.map((issue) => String(issue.path[0]));
}

describe('mockSourceConfigSchema', () => {
  it('bawaan: mode internal, laju 5/detik, latensi 20–400 ms, lonjakan 5%', () => {
    expect(mockSourceConfigSchema.parse({})).toMatchObject({
      MOCK_MODE: 'internal',
      VENDOR_RATE_LIMIT_PER_SECOND: 5,
      VENDOR_LATENCY_MIN_MS: 20,
      VENDOR_LATENCY_MAX_MS: 400,
      VENDOR_LATENCY_SPIKE_PERCENT: 5,
    });
  });

  it('mode vendor mewajibkan VENDOR_API_KEY 16–256 karakter', () => {
    expect(issuePaths({ MOCK_MODE: 'vendor' })).toEqual(['VENDOR_API_KEY']);
    expect(issuePaths({ MOCK_MODE: 'vendor', VENDOR_API_KEY: 'pendek' })).toEqual([
      'VENDOR_API_KEY',
    ]);
    expect(issuePaths({ MOCK_MODE: 'vendor', VENDOR_API_KEY: 'k'.repeat(257) })).toEqual([
      'VENDOR_API_KEY',
    ]);
    expect(issuePaths({ MOCK_MODE: 'vendor', VENDOR_API_KEY: VENDOR_KEY })).toEqual([]);
  });

  it('menolak latensi minimum di atas maksimum dan nilai di luar rentang', () => {
    expect(issuePaths({ VENDOR_LATENCY_MIN_MS: '500', VENDOR_LATENCY_MAX_MS: '100' })).toEqual([
      'VENDOR_LATENCY_MIN_MS',
    ]);
    expect(issuePaths({ VENDOR_RATE_LIMIT_PER_SECOND: '0' })).toEqual([
      'VENDOR_RATE_LIMIT_PER_SECOND',
    ]);
    expect(issuePaths({ VENDOR_LATENCY_SPIKE_PERCENT: '101' })).toEqual([
      'VENDOR_LATENCY_SPIKE_PERCENT',
    ]);
    expect(issuePaths({ MOCK_MODE: 'eksternal' })).toEqual(['MOCK_MODE']);
  });
});
