import type { GrantAction } from '@apihub/contracts';
import { describe, expect, it } from 'vitest';
import type { GlobalRole, Principal } from '../src/auth/principal.js';
import {
  applicationGrantScope,
  canReadGrant,
  decideGrantAction,
} from '../src/grants/grant-authorization.js';

const PUBLICATION = 'domain-publication';
const EMPLOYEE = 'domain-employee';

function principal(roles: GlobalRole[] = [], domains: string[] = []): Principal {
  return {
    subject: 'sub',
    userId: 'user',
    email: 'user@example.test',
    roles: new Set(roles),
    dataOwnerDomainIds: new Set(domains),
  };
}

const grant = { productDomainId: PUBLICATION };
const ACTIONS: GrantAction[] = ['suspend', 'resume', 'revoke'];

describe('matriks wewenang grant (SDD §8.2)', () => {
  it.each([
    ['platform_admin', ['allow', 'allow', 'allow']],
    ['operator', ['allow', 'allow', 'forbidden']],
    ['auditor', ['forbidden', 'forbidden', 'forbidden']],
  ] as const)('%s bukan anggota', (role, expected) => {
    const actor = principal([role]);
    expect(canReadGrant(actor, grant, false)).toBe(true);
    expect(ACTIONS.map((action) => decideGrantAction(actor, action, grant, false))).toEqual(
      expected,
    );
  });

  it('executive_viewer dan pengguna tanpa peran tidak melihat grant aplikasi lain (404)', () => {
    for (const actor of [principal(['executive_viewer']), principal()]) {
      expect(canReadGrant(actor, grant, false)).toBe(false);
      expect(ACTIONS.map((action) => decideGrantAction(actor, action, grant, false))).toEqual([
        'not_found',
        'not_found',
        'not_found',
      ]);
    }
  });

  it('Data Owner hanya berwenang di domainnya', () => {
    const owner = principal(['data_owner'], [PUBLICATION]);
    expect(ACTIONS.map((action) => decideGrantAction(owner, action, grant, false))).toEqual([
      'allow',
      'allow',
      'allow',
    ]);
    const other = principal(['data_owner'], [EMPLOYEE]);
    expect(canReadGrant(other, grant, false)).toBe(false);
    expect(decideGrantAction(other, 'suspend', grant, false)).toBe('not_found');
  });

  it('anggota aplikasi membaca grant miliknya tetapi tidak dapat mengubahnya tanpa peran', () => {
    const member = principal();
    expect(canReadGrant(member, grant, true)).toBe(true);
    expect(ACTIONS.map((action) => decideGrantAction(member, action, grant, true))).toEqual([
      'forbidden',
      'forbidden',
      'forbidden',
    ]);
  });

  it('pemisahan tugas: anggota berperan tidak dapat memulihkan grant aplikasinya sendiri', () => {
    const memberAdmin = principal(['platform_admin']);
    expect(decideGrantAction(memberAdmin, 'resume', grant, true)).toBe('separation_of_duties');
    expect(decideGrantAction(memberAdmin, 'suspend', grant, true)).toBe('allow');
    expect(decideGrantAction(memberAdmin, 'revoke', grant, true)).toBe('allow');
    const memberOwner = principal(['data_owner'], [PUBLICATION]);
    expect(decideGrantAction(memberOwner, 'resume', grant, true)).toBe('separation_of_duties');
  });
});

describe('cakupan daftar grant aplikasi', () => {
  const application = { productDomainIds: [PUBLICATION, EMPLOYEE] };

  it('anggota dan pembaca global melihat semua grant', () => {
    expect(applicationGrantScope(principal(), application, true)).toEqual({});
    for (const role of ['platform_admin', 'operator', 'auditor'] as const) {
      expect(applicationGrantScope(principal([role]), application, false)).toEqual({});
    }
  });

  it('Data Owner hanya melihat grant produk domainnya; domain lain berarti 404', () => {
    expect(
      applicationGrantScope(principal(['data_owner'], [PUBLICATION]), application, false),
    ).toEqual({
      productDomainIds: [PUBLICATION],
    });
    expect(
      applicationGrantScope(principal(['data_owner'], ['domain-lain']), application, false),
    ).toBeNull();
    expect(applicationGrantScope(principal(['executive_viewer']), application, false)).toBeNull();
  });
});
