import { describe, expect, it } from 'vitest';
import {
  bootstrapGrantRequestSchema,
  grantActionRequestSchema,
  keycloakClientIdFor,
} from '../src/index.js';

const validBody = {
  application: {
    slug: 'dashboard-kinerja-dosen',
    name: 'Dashboard Kinerja Dosen',
    organization_code: 'TRIN',
    purpose: 'Menampilkan rekap publikasi dosen per program studi.',
    owner_email: 'pemilik@example.test',
  },
  environment: 'production',
  product: 'publication-records',
  scopes: ['publication.records.read'],
  resources: {
    publications: {
      fields: ['publication_id', 'title'],
      constraints: [{ attribute: 'organization_ids', op: 'in', value: ['TRIN'] }],
    },
  },
  valid_from: '2026-12-01T00:00:00Z',
  valid_until: '2027-06-01T00:00:00Z',
  reason: 'Grant bootstrap R0 untuk uji walking skeleton.',
};

describe('bootstrapGrantRequestSchema', () => {
  it('menerima body yang sah', () => {
    expect(bootstrapGrantRequestSchema.safeParse(validBody).success).toBe(true);
  });

  it('menolak anggota body yang tidak dikenal', () => {
    expect(
      bootstrapGrantRequestSchema.safeParse({ ...validBody, role: 'platform_admin' }).success,
    ).toBe(false);
  });

  it('menolak masa grant lebih dari 12 bulan', () => {
    const result = bootstrapGrantRequestSchema.safeParse({
      ...validBody,
      valid_until: '2028-06-01T00:00:00Z',
    });
    expect(result.success).toBe(false);
  });

  it('menolak valid_until sebelum valid_from', () => {
    const result = bootstrapGrantRequestSchema.safeParse({
      ...validBody,
      valid_until: '2026-11-01T00:00:00Z',
    });
    expect(result.success).toBe(false);
  });

  it('menolak resource kosong dan alasan terlalu pendek', () => {
    expect(bootstrapGrantRequestSchema.safeParse({ ...validBody, resources: {} }).success).toBe(
      false,
    );
    expect(bootstrapGrantRequestSchema.safeParse({ ...validBody, reason: 'pendek' }).success).toBe(
      false,
    );
  });

  it('menolak operand larik lebih dari 100 nilai', () => {
    const many = Array.from({ length: 101 }, (_, index) => `ORG${index}`);
    const result = bootstrapGrantRequestSchema.safeParse({
      ...validBody,
      resources: {
        publications: {
          fields: ['title'],
          constraints: [{ attribute: 'organization_ids', op: 'in', value: many }],
        },
      },
    });
    expect(result.success).toBe(false);
  });
});

describe('grantActionRequestSchema', () => {
  it('mewajibkan alasan minimal 10 karakter', () => {
    expect(grantActionRequestSchema.safeParse({ reason: 'insiden' }).success).toBe(false);
    expect(grantActionRequestSchema.safeParse({ reason: 'Insiden keamanan #12' }).success).toBe(
      true,
    );
  });
});

describe('keycloakClientIdFor', () => {
  it('mengikuti format <slug>-<environment>', () => {
    expect(keycloakClientIdFor('dashboard-kinerja-dosen', 'production')).toBe(
      'dashboard-kinerja-dosen-production',
    );
  });
});
