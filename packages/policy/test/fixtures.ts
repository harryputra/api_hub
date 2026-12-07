import type { ClientPolicy, GrantPolicy } from '../src/index.js';

export const GRANT_ID = '0193a5f2-7c1e-7b2a-9d4e-5f6a7b8c9d0e';
export const APPLICATION_ID = '0193a5f2-7c1e-7b2a-9d4e-000000000001';

export function grant(overrides: Partial<GrantPolicy> = {}): GrantPolicy {
  return {
    grant_id: GRANT_ID,
    product: 'publication-records',
    status: 'active',
    valid_from: '2026-01-01T00:00:00.000Z',
    valid_until: '2027-01-01T00:00:00.000Z',
    scopes: ['publication.records.read'],
    policy_version: 'KP-2026-01',
    resources: {
      publications: {
        fields: ['publication_id', 'title', 'organization_ids'],
        constraints: [{ attribute: 'organization_ids', op: 'in', value: ['TRIN'] }],
      },
    },
    ...overrides,
  };
}

export function policy(overrides: Partial<ClientPolicy> = {}): ClientPolicy {
  return {
    schema_version: 1,
    client_id: 'dashboard-kinerja-production',
    application_id: APPLICATION_ID,
    environment: 'production',
    client_status: 'active',
    generation: 7,
    compiled_at: '2026-12-08T00:00:00.000Z',
    limits: { per_minute: 120, per_day: 50_000 },
    grants: [grant()],
    ...overrides,
  };
}
