import { GRANT_STATUSES, type GrantAction, type GrantStatus } from '@apihub/contracts';
import { describe, expect, it } from 'vitest';
import { GRANT_TRANSITIONS, nextGrantStatus } from '../src/grants.js';

describe('tabel transisi grant (SDD §5.7)', () => {
  const allowed: Record<GrantAction, Partial<Record<GrantStatus, GrantStatus>>> = {
    suspend: { active: 'suspended' },
    resume: { suspended: 'active' },
    revoke: { active: 'revoked', suspended: 'revoked' },
  };

  for (const action of Object.keys(GRANT_TRANSITIONS) as GrantAction[]) {
    for (const status of GRANT_STATUSES) {
      const expected = allowed[action][status] ?? null;
      it(`${action} dari ${status} → ${expected ?? 'ditolak'}`, () => {
        expect(nextGrantStatus(status, action)).toBe(expected);
      });
    }
  }

  it('setiap aksi punya nama audit yang konsisten', () => {
    expect(GRANT_TRANSITIONS.suspend.auditAction).toBe('grant.suspended');
    expect(GRANT_TRANSITIONS.resume.auditAction).toBe('grant.resumed');
    expect(GRANT_TRANSITIONS.revoke.auditAction).toBe('grant.revoked');
  });
});
