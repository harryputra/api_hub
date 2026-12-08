import {
  E2E_ADMIN_SUBJECT,
  SYNTHETIC_ORGANIZATION_UNITS,
  type BootstrapGrantRequest,
} from '@apihub/contracts';
import { writeAudit } from '../audit.js';
import type { DbClient, PrismaClient } from '../client.js';
import { createBootstrapGrant, transitionGrant } from '../grants.js';
import { newId } from '../ids.js';
import { INSTITUTION } from './essential.js';

/** Domain `.invalid` (RFC 2606): alamat akun contoh tidak pernah dapat menerima surel sungguhan. */
export const DEMO_EMAIL_DOMAIN = 'demo.apihub.invalid';

const SEED_ACTOR = 'seed-demo';
const DAY_MS = 24 * 3600 * 1000;

interface DemoUser {
  readonly key: string;
  readonly email: string;
  readonly displayName: string;
  readonly organizationCode: string;
  readonly keycloakSub?: string;
  readonly role?: {
    readonly role: string;
    readonly domainCode?: string;
    readonly decreeRef?: string;
  };
}

/** Akun contoh per peran (SDD §13.2). Hanya untuk mode demo; tidak pernah dimuat ke produksi. */
export const DEMO_USERS: readonly DemoUser[] = [
  {
    key: 'e2e-admin',
    email: `e2e-admin@${DEMO_EMAIL_DOMAIN}`,
    displayName: 'Service account apihub-e2e (sintetis)',
    organizationCode: INSTITUTION.code,
    keycloakSub: E2E_ADMIN_SUBJECT,
    role: { role: 'platform_admin' },
  },
  {
    key: 'admin',
    email: `admin@${DEMO_EMAIL_DOMAIN}`,
    displayName: 'Admin Demo (sintetis)',
    organizationCode: INSTITUTION.code,
    role: { role: 'platform_admin' },
  },
  {
    key: 'data-owner',
    email: `data-owner.publikasi@${DEMO_EMAIL_DOMAIN}`,
    displayName: 'Data Owner Publikasi (sintetis)',
    organizationCode: 'PPM',
    role: { role: 'data_owner', domainCode: 'publication', decreeRef: 'SK-DEMO/PUB/001' },
  },
  {
    key: 'operator',
    email: `operator@${DEMO_EMAIL_DOMAIN}`,
    displayName: 'Operator Demo (sintetis)',
    organizationCode: INSTITUTION.code,
    role: { role: 'operator' },
  },
  {
    key: 'auditor',
    email: `auditor@${DEMO_EMAIL_DOMAIN}`,
    displayName: 'Auditor Demo (sintetis)',
    organizationCode: INSTITUTION.code,
    role: { role: 'auditor' },
  },
  {
    key: 'owner-dashboard',
    email: `pemilik.dashboard@${DEMO_EMAIL_DOMAIN}`,
    displayName: 'Pemilik Dashboard Kinerja Dosen (sintetis)',
    organizationCode: 'TRIN',
  },
  {
    key: 'owner-sinta',
    email: `pemilik.sinta@${DEMO_EMAIL_DOMAIN}`,
    displayName: 'Pemilik SINTA Sync (sintetis)',
    organizationCode: 'TMS',
  },
];

interface DemoApplication {
  readonly request: Omit<BootstrapGrantRequest, 'valid_until'>;
  readonly validDays: number;
  readonly suspendReason?: string;
}

function demoApplications(): readonly DemoApplication[] {
  return [
    {
      request: {
        application: {
          slug: 'dashboard-kinerja-dosen',
          name: 'Dashboard Kinerja Dosen',
          organization_code: 'TRIN',
          purpose:
            'Menampilkan rekap publikasi dosen per unit untuk pemantauan kinerja (data sintetis demo).',
          owner_email: `pemilik.dashboard@${DEMO_EMAIL_DOMAIN}`,
        },
        environment: 'sandbox',
        product: 'publication-records',
        scopes: ['publication.records.read'],
        resources: {
          publications: {
            fields: [
              'publication_id',
              'title',
              'publication_type',
              'publication_year',
              'venue_name',
              'doi',
              'url',
              'indexing',
              'organization_ids',
              'updated_at',
            ],
            constraints: [{ attribute: 'publication_year', op: 'gte', value: 2019 }],
          },
        },
        reason: 'Seed demo: pilot Dashboard Kinerja Dosen dengan data sintetis.',
      },
      validDays: 180,
    },
    {
      request: {
        application: {
          slug: 'sinta-sync',
          name: 'SINTA Sync',
          organization_code: 'TMS',
          purpose: 'Sinkronisasi publikasi unit ke pelaporan eksternal (data sintetis demo).',
          owner_email: `pemilik.sinta@${DEMO_EMAIL_DOMAIN}`,
        },
        environment: 'sandbox',
        product: 'publication-records',
        scopes: ['publication.records.read'],
        resources: {
          publications: {
            fields: [
              'publication_id',
              'title',
              'publication_year',
              'authors',
              'organization_ids',
              'updated_at',
            ],
            constraints: [{ attribute: 'organization_ids', op: 'in', value: ['TRIN', 'TMS'] }],
          },
        },
        reason: 'Seed demo: contoh grant dengan batas baris per unit.',
      },
      validDays: 90,
      suspendReason: 'Seed demo: contoh grant yang ditangguhkan sementara.',
    },
  ];
}

async function ensureUnits(tx: DbClient): Promise<number> {
  const institution = await tx.organization.findUnique({
    where: { code: INSTITUTION.code },
    select: { id: true },
  });
  if (!institution)
    throw new Error('Organisasi induk belum ada; jalankan seed:essential lebih dulu.');
  for (const unit of SYNTHETIC_ORGANIZATION_UNITS) {
    await tx.organization.upsert({
      where: { code: unit.code },
      create: {
        id: newId(),
        code: unit.code,
        name: unit.name,
        orgType: 'unit',
        parentId: institution.id,
      },
      update: {},
    });
  }
  return SYNTHETIC_ORGANIZATION_UNITS.length;
}

async function ensureUser(tx: DbClient, user: DemoUser): Promise<string> {
  const organization = await tx.organization.findUniqueOrThrow({
    where: { code: user.organizationCode },
    select: { id: true },
  });
  let row = await tx.user.findUnique({ where: { email: user.email }, select: { id: true } });
  if (!row) {
    row = await tx.user.create({
      data: {
        id: newId(),
        email: user.email,
        displayName: user.displayName,
        organizationId: organization.id,
        ...(user.keycloakSub ? { keycloakSub: user.keycloakSub } : {}),
      },
      select: { id: true },
    });
    await writeAudit(tx, {
      actorType: 'system',
      actorId: SEED_ACTOR,
      action: 'user.created',
      targetType: 'user',
      targetId: row.id,
      outcome: 'success',
    });
  }
  if (user.role) {
    const scopeId = user.role.domainCode
      ? (
          await tx.apiDomain.findUniqueOrThrow({
            where: { code: user.role.domainCode },
            select: { id: true },
          })
        ).id
      : null;
    const existing = await tx.userRole.findFirst({
      where: { userId: row.id, role: user.role.role, scopeId },
      select: { id: true },
    });
    if (!existing) {
      await tx.userRole.create({
        data: {
          id: newId(),
          userId: row.id,
          role: user.role.role,
          scopeType: scopeId ? 'domain' : 'global',
          scopeId,
          decreeRef: user.role.decreeRef ?? null,
        },
      });
      await writeAudit(tx, {
        actorType: 'system',
        actorId: SEED_ACTOR,
        action: 'user.role_granted',
        targetType: 'user',
        targetId: row.id,
        outcome: 'success',
        metadata: {
          role: user.role.role,
          scope_type: scopeId ? 'domain' : 'global',
          domain: user.role.domainCode ?? null,
        },
      });
    }
  }
  return row.id;
}

export interface DemoSeedResult {
  readonly units: number;
  readonly users: number;
  readonly grantsCreated: readonly string[];
  readonly grantsSuspended: readonly string[];
  readonly applicationsSkipped: readonly string[];
}

/**
 * Seed demo (SDD §13.2), hanya untuk mode `demo`: 12 unit sintetis, akun contoh per peran,
 * service account E2E, dua aplikasi contoh dengan grant bootstrap (satu ditangguhkan).
 * Grant dibuat lewat jalur domain yang sama dengan API-30 sehingga audit dan outbox ikut tertulis;
 * Worker menerbitkan snapshot-nya. Tidak membuat grant untuk aplikasi E2E (`e2e-*`).
 */
export async function seedDemo(
  prisma: PrismaClient,
  now: Date = new Date(),
): Promise<DemoSeedResult> {
  const { units, userIds } = await prisma.$transaction(
    async (tx) => {
      const units = await ensureUnits(tx);
      const userIds = new Map<string, string>();
      for (const user of DEMO_USERS) userIds.set(user.key, await ensureUser(tx, user));
      return { units, userIds };
    },
    { timeout: 60_000 },
  );

  const adminId = userIds.get('admin');
  const operatorId = userIds.get('operator');
  if (!adminId || !operatorId) throw new Error('Akun admin atau operator demo tidak terbentuk.');

  const grantsCreated: string[] = [];
  const grantsSuspended: string[] = [];
  const applicationsSkipped: string[] = [];
  for (const demo of demoApplications()) {
    const slug = demo.request.application.slug;
    const existing = await prisma.application.findUnique({ where: { slug }, select: { id: true } });
    if (existing) {
      applicationsSkipped.push(slug);
      continue;
    }
    const result = await createBootstrapGrant(prisma, {
      request: {
        ...demo.request,
        valid_until: new Date(now.getTime() + demo.validDays * DAY_MS).toISOString(),
      },
      actor: { userId: adminId, requestId: `seed-demo-${slug}` },
      now,
    });
    grantsCreated.push(result.grant.id);
    if (demo.suspendReason) {
      await transitionGrant(prisma, {
        grantId: result.grant.id,
        action: 'suspend',
        reason: demo.suspendReason,
        actor: { userId: operatorId, requestId: `seed-demo-${slug}-suspend` },
        now,
      });
      grantsSuspended.push(result.grant.id);
    }
  }
  return { units, users: userIds.size, grantsCreated, grantsSuspended, applicationsSkipped };
}
