import { describe, expect, it } from 'vitest';
import {
  evaluateAccess,
  hasRequiredScopes,
  parseScopeClaim,
  type AccessRequest,
} from '../src/index.js';
import { grant, policy } from './fixtures.js';

const endpoint = {
  product: 'publication-records',
  resource: 'publications',
  requiredScopes: ['publication.records.read'],
};

function request(overrides: Partial<AccessRequest> = {}): AccessRequest {
  return {
    policy: policy(),
    azp: 'dashboard-kinerja-production',
    tokenScopes: new Set(['publication.records.read']),
    environment: 'production',
    endpoint,
    now: new Date('2026-06-01T00:00:00Z'),
    ...overrides,
  };
}

describe('evaluateAccess', () => {
  it('mengizinkan grant aktif dalam masa berlaku dengan scope yang cukup (E2E-01)', () => {
    const decision = evaluateAccess(request());
    expect(decision.allowed).toBe(true);
    if (decision.allowed) {
      expect(decision.resource.fields).toContain('title');
      expect(decision.grant.grant_id).toBe(grant().grant_id);
    }
  });

  it('menerima client berstatus rotating', () => {
    expect(evaluateAccess(request({ policy: policy({ client_status: 'rotating' }) })).allowed).toBe(
      true,
    );
  });

  it.each([
    [
      'azp berbeda dengan snapshot',
      { azp: 'aplikasi-lain-production' },
      'INVALID_TOKEN',
      'azp_mismatch',
    ],
    [
      'client disabled (NT-02)',
      { policy: policy({ client_status: 'disabled' }) },
      'CLIENT_DISABLED',
      'client_disabled',
    ],
    [
      'client revoked',
      { policy: policy({ client_status: 'revoked' }) },
      'CLIENT_DISABLED',
      'client_disabled',
    ],
    [
      'environment berbeda',
      { environment: 'sandbox' as const },
      'ENVIRONMENT_MISMATCH',
      'environment_mismatch',
    ],
    [
      'scope token kurang (NT-02)',
      { tokenScopes: new Set(['employee.lecturer-profile.read']) },
      'INSUFFICIENT_SCOPE',
      'token_scope_missing',
    ],
    ['tanpa grant (NT-02)', { policy: policy({ grants: [] }) }, 'NO_ACTIVE_GRANT', 'no_grant'],
    [
      'grant produk lain saja',
      { policy: policy({ grants: [grant({ product: 'employee-profiles' })] }) },
      'NO_ACTIVE_GRANT',
      'no_grant',
    ],
    [
      'grant suspended (NT-02)',
      { policy: policy({ grants: [grant({ status: 'suspended' })] }) },
      'GRANT_INACTIVE',
      'grant_suspended',
    ],
    [
      'grant kedaluwarsa',
      { now: new Date('2027-01-01T00:00:00Z') },
      'GRANT_INACTIVE',
      'grant_expired',
    ],
    [
      'grant belum berlaku',
      { now: new Date('2025-12-31T23:59:59Z') },
      'GRANT_INACTIVE',
      'grant_not_yet_valid',
    ],
    [
      'grant tanpa scope endpoint',
      { policy: policy({ grants: [grant({ scopes: ['publication.metrics.read'] })] }) },
      'INSUFFICIENT_SCOPE',
      'grant_scope_missing',
    ],
    [
      'grant tanpa resource endpoint',
      { policy: policy({ grants: [grant({ resources: {} })] }) },
      'NO_ACTIVE_GRANT',
      'resource_not_granted',
    ],
  ])('menolak %s', (_label, overrides, code, reason) => {
    const decision = evaluateAccess(request(overrides as Partial<AccessRequest>));
    expect(decision).toEqual({ allowed: false, code, reason });
  });

  it('memilih grant aktif bila ada grant lain yang suspended untuk produk yang sama', () => {
    const replacement = grant({ grant_id: '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d0f' });
    const decision = evaluateAccess(
      request({ policy: policy({ grants: [grant({ status: 'suspended' }), replacement] }) }),
    );
    expect(decision.allowed).toBe(true);
    if (decision.allowed) expect(decision.grant.grant_id).toBe(replacement.grant_id);
  });
});

describe('hasRequiredScopes', () => {
  it('butuh semua scope wajib endpoint, bukan salah satunya', () => {
    const required = ['publication.records.read', 'publication.metrics.read'];
    expect(hasRequiredScopes(required, new Set(required))).toBe(true);
    expect(hasRequiredScopes(required, new Set(['publication.records.read']))).toBe(false);
    expect(hasRequiredScopes([], new Set())).toBe(true);
  });
});

describe('parseScopeClaim', () => {
  it('memecah klaim scope dipisah spasi', () => {
    expect([...parseScopeClaim('openid  publication.records.read')]).toEqual([
      'openid',
      'publication.records.read',
    ]);
  });

  it('menghasilkan himpunan kosong untuk klaim bukan string', () => {
    expect(parseScopeClaim(['publication.records.read']).size).toBe(0);
    expect(parseScopeClaim(undefined).size).toBe(0);
  });
});
