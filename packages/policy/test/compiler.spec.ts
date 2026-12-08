import { describe, expect, it } from 'vitest';
import {
  PolicyCompileError,
  compileClientPolicy,
  evaluateMeta,
  parseClientPolicy,
  type CompileInput,
} from '../src/index.js';
import { APPLICATION_ID, GRANT_ID } from './fixtures.js';

function input(overrides: Partial<CompileInput> = {}): CompileInput {
  return {
    clientId: 'dashboard-kinerja-production',
    applicationId: APPLICATION_ID,
    environment: 'production',
    clientStatus: 'active',
    generation: 3n,
    limits: { perMinute: 120, perDay: 50_000 },
    compiledAt: new Date('2026-12-08T01:02:03Z'),
    grants: [
      {
        grantId: GRANT_ID,
        product: 'publication-records',
        status: 'active',
        validFrom: new Date('2026-01-01T00:00:00Z'),
        validUntil: new Date('2027-01-01T00:00:00Z'),
        scopes: ['publication.records.read', 'publication.records.read'],
        policyVersion: 'KP-2026-01',
        resources: {
          publications: {
            fields: ['title', 'publication_id', 'title'],
            constraints: [
              { attribute: 'publication_year', op: 'gte', value: 2015 },
              { attribute: 'organization_ids', op: 'in', value: ['TRIN', 'TRIN', 'TMS'] },
            ],
          },
        },
      },
      {
        grantId: '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d0f',
        product: 'publication-records',
        status: 'revoked',
        validFrom: new Date('2025-01-01T00:00:00Z'),
        validUntil: new Date('2026-01-01T00:00:00Z'),
        scopes: ['publication.records.read'],
        policyVersion: 'KP-2025-01',
        resources: { publications: { fields: ['title'], constraints: [] } },
      },
    ],
    ...overrides,
  };
}

describe('compileClientPolicy', () => {
  it('membangun snapshot v1 yang deterministik dan hanya memuat grant active/suspended', () => {
    const snapshot = compileClientPolicy(input());
    expect(snapshot).toEqual({
      schema_version: 1,
      client_id: 'dashboard-kinerja-production',
      application_id: APPLICATION_ID,
      environment: 'production',
      client_status: 'active',
      generation: 3,
      compiled_at: '2026-12-08T01:02:03.000Z',
      limits: { per_minute: 120, per_day: 50_000 },
      grants: [
        {
          grant_id: GRANT_ID,
          product: 'publication-records',
          status: 'active',
          valid_from: '2026-01-01T00:00:00.000Z',
          valid_until: '2027-01-01T00:00:00.000Z',
          scopes: ['publication.records.read'],
          policy_version: 'KP-2026-01',
          resources: {
            publications: {
              fields: ['publication_id', 'title'],
              constraints: [
                { attribute: 'organization_ids', op: 'in', value: ['TRIN', 'TMS'] },
                { attribute: 'publication_year', op: 'gte', value: 2015 },
              ],
            },
          },
        },
      ],
    });
    expect(compileClientPolicy(input())).toEqual(snapshot);
  });

  it('client revoked tetap menghasilkan snapshot agar Data Service menolak secara eksplisit', () => {
    const snapshot = compileClientPolicy(input({ clientStatus: 'revoked', grants: [] }));
    expect(snapshot.client_status).toBe('revoked');
    expect(snapshot.grants).toEqual([]);
  });

  it('menolak generation di luar rentang aman', () => {
    expect(() => compileClientPolicy(input({ generation: 2n ** 60n }))).toThrow(PolicyCompileError);
    expect(() => compileClientPolicy(input({ generation: -1 }))).toThrow(PolicyCompileError);
  });

  it('menolak input yang menghasilkan snapshot tidak valid', () => {
    expect(() => compileClientPolicy(input({ applicationId: 'bukan-uuid' }))).toThrow(
      PolicyCompileError,
    );
  });
});

describe('parseClientPolicy', () => {
  it('mengurai snapshot yang valid dan menolak yang rusak', () => {
    const snapshot = compileClientPolicy(input());
    expect(parseClientPolicy(JSON.stringify(snapshot))).toEqual(snapshot);
    expect(parseClientPolicy('{bukan json')).toBeNull();
    expect(parseClientPolicy(JSON.stringify({ ...snapshot, schema_version: 2 }))).toBeNull();
    expect(parseClientPolicy(JSON.stringify({ ...snapshot, extra: true }))).toBeNull();
  });
});

describe('evaluateMeta', () => {
  const now = new Date('2026-12-08T12:00:00Z');

  it('segar bila heartbeat ≤15 menit', () => {
    expect(evaluateMeta({ refreshed_at: '2026-12-08T11:50:00Z' }, now)).toBe('fresh');
  });

  it('basi bila heartbeat >15 menit', () => {
    expect(evaluateMeta({ refreshed_at: '2026-12-08T11:44:59Z' }, now)).toBe('stale');
  });

  it('hilang bila meta kosong, tanpa refreshed_at, atau tanggal rusak', () => {
    expect(evaluateMeta(null, now)).toBe('missing');
    expect(evaluateMeta({}, now)).toBe('missing');
    expect(evaluateMeta({ writer: 'worker' }, now)).toBe('missing');
    expect(evaluateMeta({ refreshed_at: 'kemarin' }, now)).toBe('missing');
  });
});
