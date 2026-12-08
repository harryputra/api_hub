import { describe, expect, it } from 'vitest';
import { ApiProblem, ERROR_CATALOG, buildProblem, isErrorCode } from '../src/index.js';

describe('buildProblem', () => {
  it('membangun Problem Details dengan code dan request_id', () => {
    expect(
      buildProblem('INSUFFICIENT_SCOPE', 'req-12345678', 'https://api.example.test/problems/'),
    ).toEqual({
      type: 'https://api.example.test/problems/insufficient-scope',
      title: 'Insufficient scope',
      status: 403,
      detail: ERROR_CATALOG.INSUFFICIENT_SCOPE.detail,
      code: 'INSUFFICIENT_SCOPE',
      request_id: 'req-12345678',
    });
  });

  it('memakai detail khusus bila diberikan', () => {
    const problem = buildProblem('NOT_FOUND', 'r-1234567', 'https://x.test/problems', 'Tidak ada.');
    expect(problem.detail).toBe('Tidak ada.');
    expect(problem.type).toBe('https://x.test/problems/not-found');
  });
});

describe('ApiProblem', () => {
  it('membawa status, detail, dan header dari katalog', () => {
    const error = new ApiProblem('UPSTREAM_UNAVAILABLE', { headers: { 'Retry-After': '30' } });
    expect(error.status).toBe(503);
    expect(error.detail).toBe(ERROR_CATALOG.UPSTREAM_UNAVAILABLE.detail);
    expect(error.headers).toEqual({ 'Retry-After': '30' });
    expect(error).toBeInstanceOf(Error);
  });
});

describe('katalog galat', () => {
  it('setiap slug unik dan status berada di rentang 4xx/5xx', () => {
    const slugs = Object.values(ERROR_CATALOG).map((entry) => entry.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const entry of Object.values(ERROR_CATALOG)) {
      expect(entry.status).toBeGreaterThanOrEqual(400);
      expect(entry.status).toBeLessThan(600);
    }
  });

  it('isErrorCode hanya menerima kode yang terdaftar', () => {
    expect(isErrorCode('INVALID_TOKEN')).toBe(true);
    expect(isErrorCode('toString')).toBe(false);
  });
});
