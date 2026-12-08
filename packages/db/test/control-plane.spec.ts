import { ApiProblem, type BootstrapGrantRequest } from '@apihub/contracts';
import { POLICY_META_KEY, parseClientPolicy, policyKey } from '@apihub/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPrismaClient, type PrismaClient } from '../src/client.js';
import { verifyAuditChain } from '../src/audit.js';
import {
  createBootstrapGrant,
  getGrantSummary,
  listApplicationGrants,
  transitionGrant,
} from '../src/grants.js';
import { claimDueOutboxEvents, markOutboxFailed, markOutboxPublished } from '../src/outbox.js';
import { loadPolicyInput } from '../src/policy-input.js';
import {
  createPolicyRedis,
  fullSync,
  heartbeat,
  isPolicyMetaPresent,
  publishClientPolicy,
  refreshClientPolicy,
  type PolicyRedis,
} from '../src/publisher.js';
import { seedDemo } from '../src/seed/demo.js';
import { seedEssential } from '../src/seed/essential.js';
import {
  createTestDatabase,
  integrationEnabled,
  REDIS_URL,
  type TestDatabase,
} from './support/environment.js';

const LIMITS = { perMinute: 120, perDay: 50_000 };
const DAY_MS = 24 * 3600 * 1000;

function bootstrapRequest(
  slug: string,
  overrides: Partial<BootstrapGrantRequest> = {},
): BootstrapGrantRequest {
  return {
    application: {
      slug,
      name: `Aplikasi uji ${slug}`,
      organization_code: 'POLMAN',
      purpose: 'Aplikasi uji integrasi control plane (data sintetis).',
      owner_email: `pemilik.${slug}@uji.apihub.invalid`,
    },
    environment: 'sandbox',
    product: 'publication-records',
    scopes: ['publication.records.read'],
    resources: {
      publications: {
        fields: ['publication_id', 'title', 'organization_ids'],
        constraints: [{ attribute: 'organization_ids', op: 'in', value: ['TRIN'] }],
      },
    },
    valid_until: new Date(Date.now() + 30 * DAY_MS).toISOString(),
    reason: 'Uji integrasi grant bootstrap R0.',
    ...overrides,
  };
}

async function expectProblem(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof ApiProblem && error.code === code,
  );
}

describe.skipIf(!integrationEnabled)('control plane: grant, outbox, dan penerbit kebijakan', () => {
  let database: TestDatabase;
  let owner: PrismaClient;
  let mgmt: PrismaClient;
  let worker: PrismaClient;
  let redis: PolicyRedis;
  let adminId: string;

  beforeAll(async () => {
    database = await createTestDatabase();
    owner = createPrismaClient({
      connectionString: database.urlFor('apihub_owner'),
      maxConnections: 2,
    });
    mgmt = createPrismaClient({
      connectionString: database.urlFor('apihub_mgmt'),
      maxConnections: 4,
    });
    worker = createPrismaClient({
      connectionString: database.urlFor('apihub_worker'),
      maxConnections: 4,
    });
    redis = createPolicyRedis({ url: REDIS_URL ?? '' });
    await redis.flushdb();
    const seeded = await seedEssential(owner, { adminEmail: 'Admin.Uji@Apihub.invalid' });
    adminId = seeded.adminUserId;
  });

  afterAll(async () => {
    await redis?.flushdb();
    redis?.disconnect();
    await Promise.all([owner?.$disconnect(), mgmt?.$disconnect(), worker?.$disconnect()]);
    await database?.drop();
  });

  it('seed esensial idempoten dan surel admin dinormalkan', async () => {
    const again = await seedEssential(owner, { adminEmail: 'admin.uji@apihub.invalid' });
    expect(again).toMatchObject({
      adminUserId: adminId,
      adminCreated: false,
      adminRoleGranted: false,
    });
    expect(await owner.apiField.count()).toBe(11);
    expect(await owner.policyVersion.count()).toBe(1);
  });

  it('grant bootstrap membuat permohonan bootstrap disetujui, grant aktif, audit, dan outbox', async () => {
    const result = await createBootstrapGrant(mgmt, {
      request: bootstrapRequest('uji-satu'),
      actor: { userId: adminId, requestId: 'req-uji-satu', sourceIp: '127.0.0.1' },
    });
    expect(result.grant).toMatchObject({
      status: 'active',
      environment: 'sandbox',
      product: 'publication-records',
      version: 0,
      keycloak_client_id: 'uji-satu-sandbox',
    });
    expect(result.policyGeneration).toBe(1);
    const request = await mgmt.accessRequest.findUniqueOrThrow({
      where: { id: result.accessRequestId },
      include: { approvalSteps: true },
    });
    expect(request).toMatchObject({ requestType: 'bootstrap', status: 'approved' });
    expect(request.approvalSteps).toHaveLength(1);
    expect(request.approvalSteps[0]).toMatchObject({
      stepType: 'bootstrap',
      decision: 'approved',
      decidedBy: adminId,
    });
    const actions = (await mgmt.auditEvent.findMany({ orderBy: { id: 'asc' } })).map(
      (event) => event.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining([
        'user.created',
        'application.created',
        'credential.registered',
        'grant.created',
      ]),
    );
    const events = await mgmt.outboxEvent.findMany({ where: { aggregateId: result.grant.id } });
    expect(events.map((event) => event.eventType)).toEqual(['grant.created']);
  });

  it('menolak grant aktif ganda, scope asing, dan pelanggaran pemisahan tugas', async () => {
    await expectProblem(
      createBootstrapGrant(mgmt, {
        request: bootstrapRequest('uji-satu'),
        actor: { userId: adminId },
      }),
      'CONFLICT',
    );
    await expectProblem(
      createBootstrapGrant(mgmt, {
        request: bootstrapRequest('uji-dua', { scopes: ['employee.lecturer-profile.read'] }),
        actor: { userId: adminId },
      }),
      'INVALID_BODY',
    );
    await expectProblem(
      createBootstrapGrant(mgmt, {
        request: bootstrapRequest('uji-tiga', {
          resources: {
            publications: {
              fields: ['title'],
              constraints: [{ attribute: 'title', op: 'eq', value: 'x' }],
            },
          },
        }),
        actor: { userId: adminId },
      }),
      'INVALID_BODY',
    );
    const selfOwned = bootstrapRequest('uji-empat');
    await expectProblem(
      createBootstrapGrant(mgmt, {
        request: {
          ...selfOwned,
          application: { ...selfOwned.application, owner_email: 'admin.uji@apihub.invalid' },
        },
        actor: { userId: adminId },
      }),
      'FORBIDDEN',
    );
    expect(
      await mgmt.application.count({
        where: { slug: { in: ['uji-dua', 'uji-tiga', 'uji-empat'] } },
      }),
    ).toBe(0);
  });

  it('snapshot ClientPolicy dari PostgreSQL ditulis bersyarat ke Redis', async () => {
    const input = await loadPolicyInput(worker, 'uji-satu-sandbox', { limits: LIMITS });
    expect(input).not.toBeNull();
    const first = await publishClientPolicy(redis, input!);
    expect(first).toEqual({ clientId: 'uji-satu-sandbox', generation: 1, written: true });
    const again = await publishClientPolicy(redis, input!);
    expect(again.written).toBe(false);
    const stored = parseClientPolicy((await redis.get(policyKey('uji-satu-sandbox'))) ?? '');
    expect(stored).toMatchObject({
      client_id: 'uji-satu-sandbox',
      environment: 'sandbox',
      client_status: 'active',
      generation: 1,
      limits: { per_minute: 120, per_day: 50_000 },
    });
    expect(stored?.grants[0]?.resources['publications']).toEqual({
      fields: ['organization_ids', 'publication_id', 'title'],
      constraints: [{ attribute: 'organization_ids', op: 'in', value: ['TRIN'] }],
    });
  });

  it('transisi grant menaikkan generation; transisi ilegal dan versi basi ditolak', async () => {
    const [grant] = await listApplicationGrants(
      mgmt,
      (await getApplicationId(mgmt, 'uji-satu')) ?? '',
    );
    expect(grant).toBeDefined();
    const suspended = await transitionGrant(mgmt, {
      grantId: grant!.id,
      action: 'suspend',
      reason: 'Uji penangguhan grant.',
      expectedVersion: 0,
      actor: { userId: adminId },
    });
    expect(suspended).toMatchObject({ from: 'active', to: 'suspended', policyGeneration: 2 });
    expect(suspended.grant.version).toBe(1);
    await expectProblem(
      transitionGrant(mgmt, {
        grantId: grant!.id,
        action: 'suspend',
        reason: 'Uji ulang suspend.',
        actor: { userId: adminId },
      }),
      'INVALID_TRANSITION',
    );
    await expectProblem(
      transitionGrant(mgmt, {
        grantId: grant!.id,
        action: 'resume',
        reason: 'Uji versi basi.',
        expectedVersion: 0,
        actor: { userId: adminId },
      }),
      'CONFLICT',
    );
    await expectProblem(
      transitionGrant(mgmt, {
        grantId: grant!.id,
        action: 'revoke',
        reason: 'Uji penolakan wewenang.',
        actor: { userId: adminId },
        authorize: () => {
          throw new ApiProblem('NOT_FOUND');
        },
      }),
      'NOT_FOUND',
    );
    const resumed = await transitionGrant(mgmt, {
      grantId: grant!.id,
      action: 'resume',
      reason: 'Uji pemulihan grant.',
      expectedVersion: 1,
      actor: { userId: adminId },
    });
    expect(resumed).toMatchObject({ to: 'active', policyGeneration: 3 });
    const revoked = await transitionGrant(mgmt, {
      grantId: grant!.id,
      action: 'revoke',
      reason: 'Uji pencabutan grant.',
      actor: { userId: adminId },
    });
    expect(revoked).toMatchObject({ to: 'revoked', policyGeneration: 4 });
    expect((await getGrantSummary(mgmt, grant!.id))?.status).toBe('revoked');
    const published = await refreshClientPolicy(worker, redis, 'uji-satu-sandbox', {
      limits: LIMITS,
    });
    expect(published).toMatchObject({ generation: 4, written: true });
    const stored = parseClientPolicy((await redis.get(policyKey('uji-satu-sandbox'))) ?? '');
    expect(stored?.grants).toEqual([]);
    expect(
      await refreshClientPolicy(worker, redis, 'tidak-ada-sandbox', { limits: LIMITS }),
    ).toBeNull();
  });

  it('outbox diambil dengan SKIP LOCKED tanpa tumpang tindih dan dimatikan setelah batas percobaan', async () => {
    let releaseFirst: () => void = () => undefined;
    const firstHolding = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let firstClaim: bigint[] = [];
    const first = worker.$transaction(async (tx) => {
      firstClaim = (await claimDueOutboxEvents(tx, 2)).map((event) => event.id);
      await firstHolding;
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const secondClaim = await worker.$transaction(async (tx) =>
      (await claimDueOutboxEvents(tx, 100)).map((event) => event.id),
    );
    releaseFirst();
    await first;
    expect(firstClaim.length).toBe(2);
    expect(secondClaim.some((id) => firstClaim.includes(id))).toBe(false);

    const outcomes = await worker.$transaction(async (tx) => {
      const [event] = await claimDueOutboxEvents(tx, 1);
      if (!event) throw new Error('tidak ada event');
      const results = [];
      let attempts = event.attempts;
      for (let index = 0; index < 8; index += 1) {
        results.push(await markOutboxFailed(tx, { id: event.id, attempts }, 'galat uji'));
        attempts += 1;
      }
      return results;
    });
    expect(outcomes.slice(0, 7).every((outcome) => outcome === 'retry')).toBe(true);
    expect(outcomes[7]).toBe('dead');

    await worker.$transaction(async (tx) => {
      for (const event of await claimDueOutboxEvents(tx, 100))
        await markOutboxPublished(tx, event.id);
    });
    const pending = await worker.outboxEvent.count({ where: { publishedAt: null, deadAt: null } });
    expect(pending).toBe(0);
  });

  it('heartbeat tidak membuat meta; sinkron penuh menulis semua snapshot lalu meta', async () => {
    await redis.flushdb();
    expect(await heartbeat(mgmt, redis, 'management-api')).toBe('meta_missing');
    expect(await isPolicyMetaPresent(redis)).toBe(false);
    const result = await fullSync(worker, redis, { limits: LIMITS, writer: 'worker' });
    expect(result).toMatchObject({
      status: 'completed',
      clients: 1,
      written: 1,
      failedClientIds: [],
      generation: 4,
    });
    expect(await redis.hget(POLICY_META_KEY, 'writer')).toBe('worker');
    expect(await redis.exists(policyKey('uji-satu-sandbox'))).toBe(1);
    expect(await heartbeat(mgmt, redis, 'management-api')).toBe('refreshed');
    expect(await redis.hget(POLICY_META_KEY, 'writer')).toBe('management-api');
  });

  it('sinkron penuh dilewati bila replika lain memegang kunci', async () => {
    const outcome = await worker.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(7262002::bigint)`;
      return fullSync(mgmt, redis, { limits: LIMITS, writer: 'worker' });
    });
    expect(outcome).toEqual({ status: 'skipped' });
  });

  it('seed demo idempoten: grant contoh dibuat sekali, satu ditangguhkan', async () => {
    const first = await seedDemo(owner);
    expect(first.units).toBe(12);
    expect(first.grantsCreated).toHaveLength(2);
    expect(first.grantsSuspended).toHaveLength(1);
    const second = await seedDemo(owner);
    expect(second.grantsCreated).toHaveLength(0);
    expect(second.applicationsSkipped).toEqual(['dashboard-kinerja-dosen', 'sinta-sync']);
    const e2eAdmin = await owner.user.findUniqueOrThrow({
      where: { keycloakSub: '5d3b2c1a-0e2e-4a11-9e2e-00000000e2e1' },
      include: { roles: true },
    });
    expect(e2eAdmin.roles.map((role) => role.role)).toEqual(['platform_admin']);
    expect(await owner.application.count({ where: { slug: { startsWith: 'e2e-' } } })).toBe(0);
    expect(await verifyAuditChain(owner)).toMatchObject({ brokenAtId: null });
  });
});

async function getApplicationId(db: PrismaClient, slug: string): Promise<string | undefined> {
  return (await db.application.findUnique({ where: { slug }, select: { id: true } }))?.id;
}
